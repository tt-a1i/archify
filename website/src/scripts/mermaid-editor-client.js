import { parseMermaidToArchify } from '../lib/mermaid-to-archify.mjs';
import { MERMAID_PRESETS } from '../lib/mermaid-presets.mjs';
import {
  ARCHIFY_EDITOR_URL,
  buildReadmeMarkdown,
  buildShareUrl,
  decodeShareFragment,
  encodeShareFragment,
  slugifyTitle,
} from '../lib/mermaid-share.mjs';
import {
  ARCHIFY_PRESETS,
  ARCHIFY_STAGE_CSS,
  HAND_DRAWN_PRESETS,
  buildStandaloneSvg,
  exportDiagramToExcalidraw,
  renderArchifyDiagram,
} from '../lib/archify-browser-engine.mjs';
import {
  VIEWER_TEMPLATE_PATH,
  assembleEditableHtml,
  resolveDirectEditMode,
} from '../lib/mermaid-editable-html.mjs';

const viewerTemplateCache = new Map();

function loadViewerTemplate(url) {
  if (!viewerTemplateCache.has(url)) {
    const promise = fetch(url, { credentials: 'same-origin' })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.text();
      })
      .catch((err) => {
        viewerTemplateCache.delete(url);
        throw err;
      });
    viewerTemplateCache.set(url, promise);
  }
  return viewerTemplateCache.get(url);
}

const RENDER_DEBOUNCE_MS = 180;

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
    titleLabel: 'Diagram title',
    titlePlaceholder: 'Custom Mermaid Diagram',
    customBadge: 'Custom',
    unsavedConfirm: 'Discard your current edits and load this starter preset?',
    lossyExportConfirm: (details) =>
      `This conversion has lossy changes (${details}). Export anyway?`,
    themeDark: 'Dark',
    themeLight: 'Light',
    presetLabel: 'Preset',
    copyLink: 'Copy editable link',
    copiedLink: 'Copied editable link',
    copyReadme: 'Copy README Markdown',
    copiedReadme: 'Copied README Markdown',
    sharePrivacy:
      'Share links are opt-in: URL fragments (#v1:…) stay client-side and aren’t sent in HTTP requests, but anyone with the link can decode your diagram source (not encrypted).',
    loadedShared: 'Loaded shared diagram from URL link',
    shareErrorPrefix: 'Could not load shared link: ',
    shareTooLargePrefix: 'Link unavailable: ',
    dismiss: 'Dismiss',
    downloadSvg: 'Download SVG',
    downloadHtml: 'Download Editable HTML',
    preparingHtml: 'Preparing HTML…',
    downloadedHtml: 'Downloaded editable HTML',
    exportExcalidraw: 'Export .excalidraw',
    editModeEnter: 'Interactive Edit (Shift+E)',
    editModeExit: 'Back to live preview',
    editModeLoading: 'Loading editor…',
    syncCanvas: 'Sync changes',
    editLoadFailed: 'Could not load interactive editor template: ',
    editHintMovable: 'Direct Edit active (movable mode): drag nodes with magnetic snap guides, Shift-drag to multi-select, double-click to edit labels, T/S for theme/preset.',
    editHintLabels: 'Direct Edit active (labels mode): edit participant and message labels, switch theme/preset, or export .excalidraw. Timeline columns remain locked.',
    editIframeTitle: 'Interactive Archify Direct Edit preview',
    copyJson: 'Copy Archify JSON',
    copiedJson: 'Copied Archify JSON',
    copyFailed: 'Copy failed — please select and copy manually.',
    downloadedSvg: 'Downloaded SVG',
    exportedExcalidraw: 'Exported .excalidraw',
    exportFailed: 'Export failed: ',
    updating: 'Updating…',
    clickHint: 'Click any node to highlight upstream & downstream connections. Drag to pan, scroll or buttons to zoom.',
    clearSelection: 'Clear highlight',
    upstream: 'Upstream',
    downstream: 'Downstream',
    none: 'none',
    fit: 'Fit',
    toolbarLabel: 'Editor controls',
    zoomOut: 'Zoom out',
    zoomIn: 'Zoom in',
    zoomControls: 'Zoom controls',
    presetsLabel: 'Starter presets',
    ctaText: 'Need all 10 diagram types, 8-language codebase analysis, offline Shift+E HTML editing, or CLI .pptx decks?',
    ctaLink: 'Install Archify Skill →',
    placeholder: 'Paste flowchart, sequenceDiagram, stateDiagram-v2, erDiagram, classDiagram, or timeline here…',
    parseErrorTitle: 'Unsupported or invalid Mermaid syntax',
    renderErrorTitle: 'Archify layout engine could not render this graph',
    supportedNote: 'Browser supports: flowchart / graph, sequenceDiagram, stateDiagram-v2, erDiagram, classDiagram, timeline',
    statsPrefix: 'Rendered with native Archify',
    reportTitle: 'Conversion report',
    reportClean: 'Clean conversion',
    reportNotes: (n) => `${n} ${n === 1 ? 'note' : 'notes'}`,
    reportPreserved: 'Preserved topology',
    reportDirections: 'Transformed directions',
    reportUndirected: (n) => `${n} undirected link${n === 1 ? '' : 's'} rendered with directional flow arrows`,
    reportShortened: 'Shortened labels (full text saved in JSON detail)',
    reportDisambiguated: 'disambiguated',
    reportOmitted: 'Omitted annotations',
    reportUnsupported: 'Unsupported syntax skipped',
    reportWarnings: 'All conversion warnings',
    benchmarkLinkLabel: 'Compare with curated showcase →',
    fallbackLabel: 'Manual copy',
  },
  zh: {
    inputLabel: 'Mermaid 输入',
    outputLabel: 'Archify 原生 SVG 预览',
    titleLabel: '图表标题',
    titlePlaceholder: '自定义 Mermaid 图表',
    customBadge: '自定义',
    unsavedConfirm: '放弃当前编辑并载入所选示例吗？',
    lossyExportConfirm: (details) =>
      `当前转换存在信息精简或忽略项（${details}），确定继续导出吗？`,
    themeDark: '深色',
    themeLight: '浅色',
    presetLabel: '视觉预设',
    copyLink: '复制可编辑链接',
    copiedLink: '已复制可编辑链接',
    copyReadme: '复制 README Markdown',
    copiedReadme: '已复制 README Markdown',
    sharePrivacy:
      '分享链接为显式主动操作：URL 片段（#v1:…）仅在浏览器本地处理、不会随 HTTP 请求发送，但持有链接的任何人均可解码图源码（非加密）。',
    loadedShared: '已从分享链接恢复图表',
    shareErrorPrefix: '无法读取分享链接：',
    shareTooLargePrefix: '无法生成分享链接：',
    dismiss: '关闭',
    downloadSvg: '下载 SVG',
    downloadHtml: '下载可编辑 HTML',
    preparingHtml: '正在生成 HTML…',
    downloadedHtml: '已下载可编辑 HTML',
    exportExcalidraw: '导出 .excalidraw',
    editModeEnter: '直接编辑 (Shift+E)',
    editModeExit: '返回实时预览',
    editModeLoading: '正在加载编辑器…',
    syncCanvas: '同步画布',
    editLoadFailed: '无法加载可编辑模板：',
    editHintMovable: '已进入直接编辑（movable 模式）：拖拽节点自动吸附对齐参考线，Shift 框选多节点，双击改字，按 T/S 切换主题/预设。',
    editHintLabels: '已进入直接编辑（labels 模式）：可修改参与者与消息文字、切换主题/预设或导出 .excalidraw；时间线列保持锁定。',
    editIframeTitle: 'Archify 交互式直接编辑预览',
    copyJson: '复制 Archify JSON',
    copiedJson: '已复制 Archify JSON',
    copyFailed: '复制失败，请手动选中复制。',
    downloadedSvg: '已下载 SVG',
    exportedExcalidraw: '已导出 .excalidraw',
    exportFailed: '导出失败：',
    updating: '更新中…',
    clickHint: '点击任意节点可高亮上下游连线；拖动平移，滚轮或按钮缩放。',
    clearSelection: '清除高亮',
    upstream: '上游',
    downstream: '下游',
    none: '无',
    fit: '适应',
    toolbarLabel: '编辑器工具栏',
    zoomOut: '缩小',
    zoomIn: '放大',
    zoomControls: '缩放控制',
    presetsLabel: '起始示例',
    ctaText: '需要全部 10 种图型、8 语言源码架构诊断、离线 Shift+E 画布微调或 CLI .pptx 演示稿？',
    ctaLink: '安装 Archify Skill →',
    placeholder: '在此粘贴 flowchart、sequenceDiagram、stateDiagram-v2、erDiagram、classDiagram 或 timeline…',
    parseErrorTitle: '暂不支持或存在语法问题',
    renderErrorTitle: 'Archify 原生布局引擎未能渲染此图',
    supportedNote: '浏览器当前支持：flowchart / graph、sequenceDiagram、stateDiagram-v2、erDiagram、classDiagram、timeline',
    statsPrefix: '已由原生 Archify 渲染',
    reportTitle: '转换报告',
    reportClean: '无损转换',
    reportNotes: (n) => `${n} 条提示`,
    reportPreserved: '保留拓扑统计',
    reportDirections: '方向转换',
    reportUndirected: (n) => `${n} 条无向连线已按工作流有向箭头渲染`,
    reportShortened: '已精简标签（完整原文已写入 JSON detail 字段）',
    reportDisambiguated: '已消歧',
    reportOmitted: '已忽略注解/指令',
    reportUnsupported: '已跳过不支持语法',
    reportWarnings: '全部转换提示',
    benchmarkLinkLabel: '查看精修 showcase 案例 →',
    fallbackLabel: '手动复制',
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
    else if (k === 'open') node.open = Boolean(v);
    else node.setAttribute(k, v === true ? 'true' : String(v));
  }
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
  }
  return node;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

function parseTrustedSvgElement(svgMarkup) {
  if (typeof svgMarkup !== 'string' || !svgMarkup.trim()) return null;
  let markup = svgMarkup.trim();
  const openTagMatch = markup.match(/<svg\b[^>]*>/);
  if (!openTagMatch) return null;
  if (!/\bxmlns\s*=/.test(openTagMatch[0])) {
    markup = markup.replace('<svg', `<svg xmlns="${SVG_NS}"`);
  }
  const parser = new DOMParser();
  const doc = parser.parseFromString(markup, 'image/svg+xml');
  if (doc.querySelector('parsererror')) return null;
  const root = doc.documentElement;
  if (!root || root.localName !== 'svg' || root.namespaceURI !== SVG_NS) return null;
  const imported = document.importNode(root, true);
  if (!(imported instanceof SVGSVGElement)) return null;
  return imported;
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
  } else if (diagram?.diagram_type === 'erd') {
    for (const e of diagram.entities || []) addNode(e.id, e.label);
    for (const r of diagram.relationships || []) addEdge(r.from, r.to);
  } else if (diagram?.diagram_type === 'class') {
    for (const tp of diagram.types || []) addNode(tp.id, tp.label);
    for (const r of diagram.relationships || []) addEdge(r.from, r.to);
  } else if (diagram?.diagram_type === 'timeline') {
    for (const ev of diagram.events || []) addNode(ev.id, ev.title);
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

function formatStatsSummary(stats) {
  if (!stats) return '';
  return Object.entries(stats).map(([k, v]) => `${v} ${k}`).join(' · ');
}

function mountEditor(root) {
  const lang = root.getAttribute('data-lang') === 'zh' ? 'zh' : 'en';
  const startHref = root.getAttribute('data-start-href') || (lang === 'zh' ? 'zh/start.html' : 'start.html');
  const benchmarkCaseHref = root.getAttribute('data-benchmark-href') || 'cases/mermaid-migration.workflow.html';
  const viewerTemplateUrl = root.getAttribute('data-viewer-template-href') || VIEWER_TEMPLATE_PATH;
  const t = COPY[lang];

  const styleId = 'archify-editor-stage-styles';
  if (!document.getElementById(styleId)) {
    const style = document.createElement('style');
    style.id = styleId;
    style.textContent = ARCHIFY_STAGE_CSS;
    document.head.appendChild(style);
  }

  const initialPreset = MERMAID_PRESETS[0];
  let activePresetId = initialPreset.id;
  let docTitle = lang === 'zh' ? initialPreset.labelZh : initialPreset.labelEn;
  let hasCustomTitle = false;
  let isDirty = false;
  let source = initialPreset.code;
  let debouncedSource = initialPreset.code;
  let debouncedTitle = docTitle.trim() || t.titlePlaceholder;
  let theme = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
  let visualPreset = 'signal-flow';
  let zoom = 1;
  let pan = { x: 0, y: 0 };
  let selectedId = null;
  let result = null;
  let adjacency = { labels: new Map(), incoming: new Map(), outgoing: new Map() };
  let toastTimer = null;
  let toastMessage = null;
  let shareNotice = null;
  let copyFallbackText = null;
  let copyFallbackLabel = t.fallbackLabel;
  let reportOpen = false;
  let lastFitKey = null;
  let debounceTimer = null;
  let diagramGen = 0;
  let userEdited = false;
  let userTouchedTheme = false;
  let userTouchedPreset = false;
  let lastDiagramRef = null;
  let editMode = false;
  let editLoading = false;
  let editDirty = false;
  let editRequestId = 0;
  let editIframe = null;
  let htmlDownloading = false;
  const drag = { active: false, startX: 0, startY: 0, origX: 0, origY: 0 };

  const getEffectiveTitle = () => docTitle.trim() || t.titlePlaceholder;
  const getExportSlug = () => slugifyTitle(getEffectiveTitle());
  const isRenderStale = () => source !== debouncedSource || getEffectiveTitle() !== debouncedTitle;

  const shell = el('div', { className: 'me-shell', 'data-editor-theme': theme });
  const btnDark = el('button', { type: 'button', className: 'me-pill-btn', text: t.themeDark });
  const btnLight = el('button', { type: 'button', className: 'me-pill-btn', text: t.themeLight });
  const presetSelect = el('select', { className: 'me-select', 'aria-label': t.presetLabel }, ARCHIFY_PRESETS.map((p) => (
    el('option', {
      value: p,
      text: `${PRESET_LABELS[p]?.[lang] || p}${HAND_DRAWN_PRESETS.includes(p) && !PRESET_LABELS[p] ? ' (sketch)' : ''}`,
    })
  )));
  presetSelect.value = visualPreset;

  const btnCopyLink = el('button', { type: 'button', className: 'me-pill-btn', text: t.copyLink });
  const btnCopyReadme = el('button', { type: 'button', className: 'me-pill-btn', text: t.copyReadme });
  const btnCopy = el('button', { type: 'button', className: 'me-pill-btn', text: t.copyJson });
  const btnExcalidraw = el('button', { type: 'button', className: 'me-pill-btn', text: t.exportExcalidraw });
  const btnHtml = el('button', { type: 'button', className: 'me-pill-btn', text: t.downloadHtml });
  const btnSvg = el('button', { type: 'button', className: 'me-pill-btn me-pill-btn--primary', text: t.downloadSvg });

  const toolbar = el('div', { className: 'me-toolbar', role: 'toolbar', 'aria-label': t.toolbarLabel }, [
    el('div', { className: 'me-toolbar-group' }, [
      btnDark,
      btnLight,
      el('label', { className: 'me-badge', style: 'gap:0.45rem' }, [el('span', { text: t.presetLabel }), presetSelect]),
    ]),
    el('div', { className: 'me-toolbar-group' }, [btnCopyLink, btnCopyReadme, btnCopy, btnExcalidraw, btnHtml, btnSvg]),
  ]);

  const shareNoticeWrap = el('span', { className: 'me-share-notice', role: 'status', hidden: 'hidden' });
  const shareBar = el('div', { className: 'me-share-bar' }, [
    el('span', { text: t.sharePrivacy }),
    shareNoticeWrap,
  ]);

  const inputTypeSpan = el('span');

  const titleInput = el('input', {
    type: 'text',
    className: 'me-title-input',
    maxlength: '120',
    placeholder: t.titlePlaceholder,
    'aria-label': t.titleLabel,
  });
  titleInput.value = docTitle;

  const customPill = el('em', { className: 'me-custom-pill', text: t.customBadge, hidden: 'hidden' });
  const fileHintCode = el('code', { text: `archify-${getExportSlug()}.svg` });
  const docMeta = el('div', { className: 'me-doc-meta' }, [
    el('label', { className: 'me-doc-title-label' }, [
      el('span', { text: t.titleLabel }),
      titleInput,
    ]),
    el('span', { className: 'me-file-hint' }, [customPill, fileHintCode]),
  ]);

  const presetButtons = MERMAID_PRESETS.map((p) => {
    const btn = el('button', {
      type: 'button',
      className: `me-preset-chip${p.isBenchmark ? ' me-preset-chip--benchmark' : ''}`,
    }, [
      el('strong', { text: lang === 'zh' ? p.labelZh : p.labelEn }),
      el('span', { text: lang === 'zh' ? p.descZh : p.descEn }),
    ]);
    btn.addEventListener('click', () => handleLoadPreset(p.id));
    return { id: p.id, btn };
  });

  const benchmarkNote = el('div', { className: 'me-benchmark-note', hidden: 'hidden' });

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
  const btnSyncCanvas = el('button', { type: 'button', className: 'me-sync-btn', text: t.syncCanvas, hidden: 'hidden' });
  const btnEditMode = el('button', {
    type: 'button',
    className: 'me-edit-toggle',
    'aria-pressed': 'false',
    'aria-keyshortcuts': 'Shift+E',
    text: t.editModeEnter,
  });
  const toastEl = el('div', { className: 'me-toast', role: 'status', hidden: 'hidden' });
  const stage = el('div', { className: 'archify-stage', 'data-theme': theme, 'data-preset': visualPreset });
  const zoomLabel = el('span', { className: 'me-zoom-btn', style: 'cursor:default', text: '100%' });
  const btnZoomOut = el('button', { type: 'button', className: 'me-zoom-btn', 'aria-label': t.zoomOut, text: '−' });
  const btnZoomIn = el('button', { type: 'button', className: 'me-zoom-btn', 'aria-label': t.zoomIn, text: '+' });
  const btnFit = el('button', { type: 'button', className: 'me-zoom-btn', text: t.fit });

  const viewport = el('div', { className: 'me-viewport' }, [
    toastEl,
    stage,
    el('div', { className: 'me-zoom-controls', 'aria-label': t.zoomControls }, [btnZoomOut, zoomLabel, btnZoomIn, btnFit]),
  ]);
  const inspector = el('div', { className: 'me-inspector' });

  const split = el('div', { className: 'me-split' }, [
    el('div', { className: 'me-pane-left' }, [
      el('div', { className: 'me-pane-head' }, [el('span', { text: t.inputLabel }), inputTypeSpan]),
      docMeta,
      el('div', { className: 'me-preset-strip', role: 'group', 'aria-label': t.presetsLabel }, presetButtons.map((x) => x.btn)),
      benchmarkNote,
      textarea,
      errorBox,
      statusBar,
    ]),
    el('div', { className: 'me-pane-right' }, [
      el('div', { className: 'me-pane-head' }, [
        el('span', { text: t.outputLabel }),
        el('div', { className: 'me-pane-head-actions' }, [outputMetaSpan, btnSyncCanvas, btnEditMode]),
      ]),
      viewport,
      inspector,
    ]),
  ]);

  const cta = el('div', { className: 'me-cta-strip' }, [
    el('span', { text: t.ctaText }),
    el('a', { href: startHref, text: t.ctaLink }),
  ]);

  shell.append(toolbar, shareBar, split, cta);
  root.replaceChildren(shell);

  function flashToast(msg) {
    toastMessage = msg;
    toastEl.textContent = msg;
    toastEl.hidden = false;
    if (toastTimer) window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      if (toastMessage === msg) {
        toastMessage = null;
        toastEl.hidden = true;
      }
    }, 2400);
  }

  function renderShareNotice() {
    shareNoticeWrap.replaceChildren();
    if (!shareNotice) {
      shareNoticeWrap.hidden = true;
      return;
    }
    const dismissBtn = el('button', { type: 'button', className: 'me-link-btn', text: t.dismiss });
    dismissBtn.addEventListener('click', () => {
      shareNotice = null;
      renderShareNotice();
    });
    shareNoticeWrap.append(shareNotice, ' ', dismissBtn);
    shareNoticeWrap.hidden = false;
  }

  function updateMetaUI() {
    presetButtons.forEach(({ id, btn }) => btn.setAttribute('aria-pressed', String(activePresetId === id)));
    customPill.hidden = Boolean(activePresetId);
    fileHintCode.textContent = `archify-${getExportSlug()}.svg`;

    const activePreset = activePresetId ? MERMAID_PRESETS.find((p) => p.id === activePresetId) : null;
    benchmarkNote.replaceChildren();
    if (activePreset?.isBenchmark) {
      const noteText = lang === 'zh' ? activePreset.benchmarkNoteZh : activePreset.benchmarkNoteEn;
      benchmarkNote.append(
        el('span', {}, [
          noteText,
          ' ',
          el('a', { href: benchmarkCaseHref, text: t.benchmarkLinkLabel }),
        ]),
      );
      benchmarkNote.hidden = false;
    } else {
      benchmarkNote.hidden = true;
    }

    const stale = isRenderStale();
    btnCopyLink.disabled = !source.trim();
    btnCopyReadme.disabled = !source.trim();
    const disableExport = !result?.ok || stale;
    btnCopy.disabled = disableExport;
    btnExcalidraw.disabled = disableExport;
    btnSvg.disabled = disableExport;
    btnHtml.disabled = disableExport || htmlDownloading;
    btnHtml.textContent = htmlDownloading ? t.preparingHtml : t.downloadHtml;
    btnEditMode.disabled = editLoading || (!editMode && !result?.ok);
    btnEditMode.setAttribute('aria-pressed', String(editMode));
    btnEditMode.textContent = editLoading ? t.editModeLoading : (editMode ? t.editModeExit : t.editModeEnter);
    btnSyncCanvas.hidden = !(editMode && editDirty && result?.ok && !stale);

    const detected = result
      ? (result.ok
        ? result.parsed.diagramType
        : result.phase === 'parse'
          ? result.parsed.detectedType || 'mermaid'
          : result.parsed.diagramType)
      : 'mermaid';
    inputTypeSpan.textContent = stale ? `${t.updating} · ${detected}` : detected;
  }

  function renderStatusBar() {
    statusBar.replaceChildren();
    if (result?.ok) {
      const statsSummary = formatStatsSummary(result.parsed.stats);
      const report = result.parsed.report;
      const reportNoteCount = result.parsed.warnings?.length || 0;
      const summary = el('summary', { className: 'me-report-summary' }, [
        el('span', { text: `${t.statsPrefix} (${result.parsed.diagramType}): ${statsSummary}` }),
        el('span', {
          className: `me-report-badge${report?.isLossy ? ' me-report-badge--warn' : ''}`,
          text: `${t.reportTitle}: ${reportNoteCount > 0 ? t.reportNotes(reportNoteCount) : t.reportClean}`,
        }),
      ]);

      const body = el('div', { className: 'me-report-body' }, [
        el('div', { className: 'me-report-row' }, [
          el('strong', { text: `${t.reportPreserved}:` }),
          ` ${statsSummary}`,
        ]),
      ]);

      if (report?.transformedDirections?.length) {
        body.appendChild(el('div', { className: 'me-report-row' }, [
          el('strong', { text: `${t.reportDirections}:` }),
          ` ${report.transformedDirections.map((d) => `${d.from} → ${d.to}`).join(', ')}`,
        ]));
      }
      if (report?.undirectedEdges > 0) {
        body.appendChild(el('div', { className: 'me-report-row', text: t.reportUndirected(report.undirectedEdges) }));
      }
      if (report?.shortenedLabels?.length) {
        body.appendChild(el('div', { className: 'me-report-section' }, [
          el('strong', { text: `${t.reportShortened} (${report.shortenedLabels.length}):` }),
          el('ul', {}, report.shortenedLabels.map((entry) => (
            el('li', {}, [
              el('code', { text: entry.kind }),
              ' ',
              el('span', { text: `"${entry.original}"` }),
              ' → ',
              el('strong', { text: `"${entry.displayed}"` }),
              entry.disambiguated ? ` (${t.reportDisambiguated})` : '',
            ])
          ))),
        ]));
      }
      if (report?.omittedAnnotations?.length) {
        body.appendChild(el('div', { className: 'me-report-section' }, [
          el('strong', { text: `${t.reportOmitted} (${report.omittedAnnotations.length}):` }),
          el('ul', {}, report.omittedAnnotations.map((entry) => (
            el('li', {}, [
              `Line ${entry.line} (`,
              el('code', { text: entry.kind }),
              `): ${entry.text}`,
            ])
          ))),
        ]));
      }
      if (report?.unsupportedSyntax?.length) {
        body.appendChild(el('div', { className: 'me-report-section' }, [
          el('strong', { text: `${t.reportUnsupported} (${report.unsupportedSyntax.length}):` }),
          el('ul', {}, report.unsupportedSyntax.map((entry) => (
            el('li', {}, [
              `Line ${entry.line}: `,
              el('code', { text: entry.text }),
              ` — ${entry.reason}`,
            ])
          ))),
        ]));
      }
      if (result.parsed.warnings?.length) {
        body.appendChild(el('div', { className: 'me-report-section' }, [
          el('strong', { text: `${t.reportWarnings} (${result.parsed.warnings.length}):` }),
          el('ul', {}, result.parsed.warnings.map((w) => el('li', { text: w }))),
        ]));
      }

      const details = el('details', { className: 'me-report', open: reportOpen }, [summary, body]);
      details.addEventListener('toggle', () => {
        reportOpen = details.open;
      });
      statusBar.appendChild(details);
    } else {
      statusBar.appendChild(el('span', { text: t.supportedNote }));
    }

    if (copyFallbackText !== null) {
      const fb = el('textarea', {
        className: 'me-textarea me-fallback-textarea',
        readonly: 'readonly',
        'aria-label': copyFallbackLabel,
      });
      fb.value = copyFallbackText;
      fb.addEventListener('focus', () => fb.select());
      statusBar.appendChild(fb);
      window.requestAnimationFrame(() => {
        fb.focus();
        fb.select();
      });
    }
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
    zoom = Number(Math.max(0.2, Math.min(1.15, Math.min(availW / vw, availH / vh))).toFixed(2));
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
    if (editMode && result?.ok) {
      const mode = resolveDirectEditMode(result.parsed.diagramType);
      inspector.append(el('span', { text: mode === 'movable' ? t.editHintMovable : t.editHintLabels }));
    } else if (selectedId && adjacency.labels.has(selectedId)) {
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

  function unmountEditIframe() {
    editRequestId += 1;
    editMode = false;
    editLoading = false;
    editDirty = false;
    if (editIframe) {
      editIframe.remove();
      editIframe = null;
    }
    viewport.classList.remove('me-viewport--edit');
    updateMetaUI();
    updateThemeAndSelection();
  }

  function syncEditIframeAppearance() {
    if (!editMode || !editIframe?.contentWindow) return;
    editIframe.contentWindow.postMessage(
      { type: 'archify-preview-appearance', theme, preset: visualPreset },
      '*',
    );
  }

  async function mountOrRefreshEditIframe() {
    if (!result?.ok) return;
    const reqId = (editRequestId += 1);
    const snapshot = {
      svg: result.svg,
      diagram: result.diagram,
      diagramType: result.parsed.diagramType,
      title: getEffectiveTitle(),
      locale: lang,
    };
    const snapshotGen = diagramGen;
    const snapshotSource = source;
    const snapshotTitle = snapshot.title;
    editLoading = true;
    updateMetaUI();
    try {
      const templateHtml = await loadViewerTemplate(viewerTemplateUrl);
      if (reqId !== editRequestId) return;
      const html = assembleEditableHtml({
        templateHtml,
        ...snapshot,
        theme,
        preset: visualPreset,
        preview: true,
        autoEnterEdit: true,
      });
      if (!editIframe) {
        editIframe = el('iframe', {
          className: 'me-edit-iframe',
          sandbox: 'allow-scripts allow-downloads',
          title: t.editIframeTitle,
        });
        viewport.appendChild(editIframe);
      }
      editIframe.srcdoc = html;
      editMode = true;
      editDirty = snapshotGen !== diagramGen
        || snapshotSource !== source
        || snapshotTitle !== getEffectiveTitle()
        || isRenderStale();
      viewport.classList.add('me-viewport--edit');
    } catch (err) {
      if (reqId !== editRequestId) return;
      if (!editMode) {
        if (editIframe) {
          editIframe.remove();
          editIframe = null;
        }
        viewport.classList.remove('me-viewport--edit');
      }
      flashToast(`${t.editLoadFailed}${err?.message || String(err)}`);
    } finally {
      if (reqId === editRequestId) {
        editLoading = false;
        updateMetaUI();
        updateThemeAndSelection();
      }
    }
  }

  function toggleEditMode() {
    if (editLoading) return;
    if (editMode) {
      unmountEditIframe();
      return;
    }
    if (debounceTimer) {
      window.clearTimeout(debounceTimer);
      debounceTimer = null;
      recomputeAndRender({ fromUserEdit: false });
    }
    if (!result?.ok) return;
    mountOrRefreshEditIframe();
  }

  function recomputeAndRender({ fromUserEdit = false, refreshEditFrame = false } = {}) {
    debouncedSource = source;
    debouncedTitle = getEffectiveTitle();

    let parsed;
    try {
      parsed = parseMermaidToArchify(debouncedSource, {
        title: debouncedTitle,
        titleOverride: hasCustomTitle,
      });
    } catch (err) {
      parsed = {
        ok: false,
        code: 'PARSE_EXCEPTION',
        error: err?.message || String(err),
        line: null,
        detectedType: 'mermaid',
        hint: t.supportedNote,
      };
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

    if (result.diagram !== lastDiagramRef) {
      lastDiagramRef = result.diagram;
      diagramGen += 1;
      copyFallbackText = null;
    }

    if (result.ok && result.parsed.report) {
      const r = result.parsed.report;
      const hasMaterialLoss = r.shortenedLabels.length > 0
        || r.omittedAnnotations.length > 0
        || r.unsupportedSyntax.length > 0
        || r.undirectedEdges > 0;
      if (hasMaterialLoss) reportOpen = true;
    }

    adjacency = buildAdjacency(result.diagram);
    errorBox.replaceChildren();
    stage.replaceChildren();

    if (result.ok) {
      errorBox.hidden = true;
      const svgEl = parseTrustedSvgElement(result.svg);
      if (svgEl) {
        const vb = svgEl.getAttribute('viewBox')?.trim().split(/[\s,]+/).map(Number);
        if (vb && vb.length === 4 && vb.every(Number.isFinite) && vb[2] > 0 && vb[3] > 0) {
          if (!svgEl.hasAttribute('width')) svgEl.setAttribute('width', String(vb[2]));
          if (!svgEl.hasAttribute('height')) svgEl.setAttribute('height', String(vb[3]));
        }
        const wrap = el('div', { className: 'me-stage-transform' }, [svgEl]);
        stage.appendChild(wrap);
        applyTransform();
        const fitKey = `${activePresetId ?? 'custom'}:${result.parsed.diagramType}`;
        if (fitKey !== lastFitKey) {
          lastFitKey = fitKey;
          window.requestAnimationFrame(fitToView);
        }
      } else {
        result = {
          ok: false,
          phase: 'render',
          parsed: result.parsed,
          svg: '',
          diagram: result.diagram,
          error: 'Rendered SVG could not be parsed safely.',
        };
        errorBox.hidden = false;
        errorBox.append(el('strong', { text: t.renderErrorTitle }), el('div', { text: result.error }));
        errorBox.append(el('div', { className: 'me-error-hint', text: t.supportedNote }));
        stage.appendChild(el('div', { style: 'padding:2rem;text-align:center;opacity:0.65;font-size:0.88rem', text: result.error }));
        lastFitKey = null;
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
      stage.appendChild(el('div', { style: 'padding:2rem;text-align:center;opacity:0.65;font-size:0.88rem', text: result.error }));
      lastFitKey = null;
    }

    updateMetaUI();
    renderStatusBar();
    updateThemeAndSelection();

    if (editMode) {
      if (refreshEditFrame && result.ok) {
        mountOrRefreshEditIframe();
      } else if (fromUserEdit) {
        editDirty = true;
        updateMetaUI();
      }
    }
  }

  function scheduleRender() {
    updateMetaUI();
    if (debounceTimer) window.clearTimeout(debounceTimer);
    debounceTimer = window.setTimeout(() => {
      debounceTimer = null;
      recomputeAndRender({ fromUserEdit: true });
    }, RENDER_DEBOUNCE_MS);
  }

  function confirmLossyExport() {
    if (!result?.ok || isRenderStale()) return false;
    const r = result.parsed.report;
    const parts = [];
    if (r?.shortenedLabels?.length) {
      parts.push(lang === 'zh' ? `${r.shortenedLabels.length} 个标签已精简` : `${r.shortenedLabels.length} shortened label(s)`);
    }
    if (r?.undirectedEdges > 0) {
      parts.push(lang === 'zh' ? `${r.undirectedEdges} 条无向连线转为有向箭头` : `${r.undirectedEdges} undirected link(s) converted to directional arrows`);
    }
    if (r?.omittedAnnotations?.length) {
      parts.push(lang === 'zh' ? `${r.omittedAnnotations.length} 条注解已忽略` : `${r.omittedAnnotations.length} omitted annotation(s)`);
    }
    if (r?.unsupportedSyntax?.length) {
      parts.push(lang === 'zh' ? `${r.unsupportedSyntax.length} 行语法已跳过` : `${r.unsupportedSyntax.length} skipped line(s)`);
    }
    if (!parts.length) return true;
    return window.confirm(t.lossyExportConfirm(parts.join(', ')));
  }

  function handleLoadPreset(presetId) {
    const p = MERMAID_PRESETS.find((item) => item.id === presetId);
    if (!p) return;
    const nextTitle = lang === 'zh' ? p.labelZh : p.labelEn;
    if (isDirty && (source !== p.code || docTitle !== nextTitle) && !window.confirm(t.unsavedConfirm)) {
      return;
    }
    userEdited = true;
    if (debounceTimer) {
      window.clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    activePresetId = p.id;
    docTitle = nextTitle;
    hasCustomTitle = false;
    titleInput.value = docTitle;
    isDirty = false;
    source = p.code;
    textarea.value = source;
    selectedId = null;
    reportOpen = false;
    shareNotice = null;
    lastFitKey = null;
    renderShareNotice();
    recomputeAndRender({ refreshEditFrame: editMode });
  }

  async function copyTextWithFallback(text, successMsg, label, { staleOnDiagramChange = false } = {}) {
    const gen = diagramGen;
    try {
      await navigator.clipboard.writeText(text);
      if (staleOnDiagramChange && diagramGen !== gen) return;
      copyFallbackText = null;
      renderStatusBar();
      flashToast(successMsg);
    } catch {
      if (staleOnDiagramChange && diagramGen !== gen) return;
      let copied = false;
      const ta = el('textarea', { 'aria-hidden': 'true' });
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        copied = document.execCommand('copy');
      } catch {
        copied = false;
      } finally {
        ta.remove();
      }
      if (copied) {
        copyFallbackText = null;
        renderStatusBar();
        flashToast(successMsg);
      } else {
        copyFallbackLabel = label;
        copyFallbackText = text;
        renderStatusBar();
        flashToast(t.copyFailed);
      }
    }
  }

  async function buildCurrentShareFragment(snapshot = null) {
    const payload = snapshot || {
      v: 1,
      source,
      preset: visualPreset,
      theme,
      title: getEffectiveTitle(),
      titleOverride: hasCustomTitle,
    };
    const encoded = await encodeShareFragment(payload);
    if (!encoded.ok) {
      shareNotice = `${t.shareTooLargePrefix}${encoded.error}`;
      renderShareNotice();
      return null;
    }
    shareNotice = null;
    renderShareNotice();
    return encoded.fragment;
  }

  btnDark.addEventListener('click', () => {
    userTouchedTheme = true;
    theme = 'dark';
    updateThemeAndSelection();
    syncEditIframeAppearance();
  });
  btnLight.addEventListener('click', () => {
    userTouchedTheme = true;
    theme = 'light';
    updateThemeAndSelection();
    syncEditIframeAppearance();
  });
  presetSelect.addEventListener('change', (ev) => {
    userTouchedPreset = true;
    visualPreset = ev.target.value;
    if (debounceTimer) {
      window.clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    // Preserve Direct Edit canvas edits & undo history by updating preset in-place via postMessage.
    recomputeAndRender({ refreshEditFrame: false });
    syncEditIframeAppearance();
  });
  btnEditMode.addEventListener('click', toggleEditMode);
  btnSyncCanvas.addEventListener('click', () => {
    if (!editMode) return;
    if (debounceTimer) {
      window.clearTimeout(debounceTimer);
      debounceTimer = null;
      recomputeAndRender({ refreshEditFrame: true });
    } else if (result?.ok) {
      mountOrRefreshEditIframe();
    }
  });
  titleInput.addEventListener('input', (ev) => {
    userEdited = true;
    docTitle = ev.target.value;
    hasCustomTitle = true;
    isDirty = true;
    scheduleRender();
  });
  textarea.addEventListener('input', (ev) => {
    userEdited = true;
    source = ev.target.value;
    activePresetId = null;
    isDirty = true;
    selectedId = null;
    scheduleRender();
  });
  btnZoomOut.addEventListener('click', () => { zoom = Number(Math.max(0.2, zoom - 0.15).toFixed(2)); applyTransform(); });
  btnZoomIn.addEventListener('click', () => { zoom = Number(Math.min(2.5, zoom + 0.15).toFixed(2)); applyTransform(); });
  btnFit.addEventListener('click', fitToView);

  btnCopyLink.addEventListener('click', async () => {
    const fragment = await buildCurrentShareFragment();
    if (!fragment) return;
    const base = `${window.location.origin}${window.location.pathname}`;
    const url = buildShareUrl(base, fragment);
    await copyTextWithFallback(url, t.copiedLink, t.copyLink);
  });

  btnCopyReadme.addEventListener('click', async () => {
    const snapshot = {
      v: 1,
      source,
      preset: visualPreset,
      theme,
      title: getEffectiveTitle(),
      titleOverride: hasCustomTitle,
    };
    const snapshotSlug = slugifyTitle(snapshot.title);
    const fragment = await buildCurrentShareFragment(snapshot);
    if (!fragment) return;
    const canonicalBase = lang === 'zh' ? 'https://archify.si/zh/mermaid-editor' : ARCHIFY_EDITOR_URL;
    const shareUrl = buildShareUrl(canonicalBase, fragment);
    const md = buildReadmeMarkdown({
      title: snapshot.title,
      shareUrl,
      svgPath: `docs/archify-${snapshotSlug}.svg`,
    });
    await copyTextWithFallback(md, t.copiedReadme, t.copyReadme);
  });

  btnSvg.addEventListener('click', () => {
    if (!confirmLossyExport()) return;
    const svg = stage.querySelector('svg');
    if (!svg) return;
    triggerDownload(`archify-${getExportSlug()}.svg`, buildStandaloneSvg(svg, { theme, preset: visualPreset }), 'image/svg+xml;charset=utf-8');
    flashToast(t.downloadedSvg);
  });

  btnHtml.addEventListener('click', async () => {
    if (htmlDownloading || !confirmLossyExport()) return;
    if (!result?.ok || isRenderStale()) return;
    const snapshot = {
      svg: result.svg,
      diagram: result.diagram,
      diagramType: result.parsed.diagramType,
      title: getEffectiveTitle(),
      theme,
      preset: visualPreset,
      locale: lang,
      slug: getExportSlug(),
    };
    htmlDownloading = true;
    updateMetaUI();
    try {
      const templateHtml = await loadViewerTemplate(viewerTemplateUrl);
      const html = assembleEditableHtml({
        templateHtml,
        svg: snapshot.svg,
        diagram: snapshot.diagram,
        diagramType: snapshot.diagramType,
        title: snapshot.title,
        theme: snapshot.theme,
        preset: snapshot.preset,
        locale: snapshot.locale,
        preview: false,
      });
      triggerDownload(`archify-${snapshot.slug}.html`, html, 'text/html;charset=utf-8');
      flashToast(t.downloadedHtml);
    } catch (err) {
      flashToast(`${t.editLoadFailed}${err?.message || String(err)}`);
    } finally {
      htmlDownloading = false;
      updateMetaUI();
    }
  });

  btnExcalidraw.addEventListener('click', () => {
    if (!confirmLossyExport()) return;
    const svg = stage.querySelector('svg');
    if (!svg) return;
    try {
      const scene = exportDiagramToExcalidraw(svg, { theme, preset: visualPreset });
      triggerDownload(`archify-${getExportSlug()}.excalidraw`, `${JSON.stringify(scene, null, 2)}\n`, 'application/json;charset=utf-8');
      flashToast(t.exportedExcalidraw);
    } catch (err) {
      flashToast(`${t.exportFailed}${err?.message || String(err)}`);
    }
  });

  btnCopy.addEventListener('click', async () => {
    if (!result?.diagram || isRenderStale()) return;
    await copyTextWithFallback(JSON.stringify(result.diagram, null, 2), t.copiedJson, t.copyJson, { staleOnDiagramChange: true });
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
    zoom = Number(Math.max(0.2, Math.min(2.5, zoom + (ev.deltaY > 0 ? -0.1 : 0.1))).toFixed(2));
    applyTransform();
  }, { passive: false });

  window.addEventListener('archify:themechange', (ev) => {
    const next = ev?.detail?.theme;
    if (next === 'dark' || next === 'light') {
      userTouchedTheme = true;
      theme = next;
      updateThemeAndSelection();
    }
  });
  window.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && !editMode && selectedId !== null) {
      selectedId = null;
      updateThemeAndSelection();
      return;
    }
    if (ev.shiftKey && !ev.metaKey && !ev.ctrlKey && !ev.altKey && (ev.key === 'E' || ev.key === 'e')) {
      const active = document.activeElement;
      const inEditable = active instanceof HTMLElement && (
        active.tagName === 'INPUT'
        || active.tagName === 'TEXTAREA'
        || active.tagName === 'SELECT'
        || active.isContentEditable
      );
      if (!inEditable) {
        ev.preventDefault();
        toggleEditMode();
      }
    }
  });

  // Initial render.
  renderShareNotice();
  recomputeAndRender();

  // Auto-hydrate shared diagram from URL fragment (#v1:...). Never throws on corrupt hash.
  const hash = window.location.hash;
  if (hash && hash.startsWith('#v1:')) {
    decodeShareFragment(hash).then((decoded) => {
      if (userEdited) return;
      if (!decoded.ok) {
        shareNotice = `${t.shareErrorPrefix}${decoded.error}`;
        renderShareNotice();
        return;
      }
      const { state } = decoded;
      const exactPreset = MERMAID_PRESETS.find((p) => p.code === state.source);
      source = state.source;
      textarea.value = source;
      activePresetId = exactPreset ? exactPreset.id : null;
      const presetTitle = exactPreset ? (lang === 'zh' ? exactPreset.labelZh : exactPreset.labelEn) : null;
      docTitle = state.title || presetTitle || t.titlePlaceholder;
      if (typeof state.titleOverride === 'boolean') {
        hasCustomTitle = state.titleOverride;
      } else {
        const isPresetFallbackTitle = Boolean(
          exactPreset && state.title && (state.title === exactPreset.labelEn || state.title === exactPreset.labelZh),
        );
        hasCustomTitle = Boolean(state.title && !isPresetFallbackTitle);
      }
      titleInput.value = docTitle;
      isDirty = false;
      if (!userTouchedTheme && (state.theme === 'dark' || state.theme === 'light')) {
        theme = state.theme;
      }
      if (!userTouchedPreset && state.preset && ARCHIFY_PRESETS.includes(state.preset)) {
        visualPreset = state.preset;
        presetSelect.value = visualPreset;
      }
      selectedId = null;
      reportOpen = false;
      shareNotice = null;
      lastFitKey = null;
      renderShareNotice();
      if (debounceTimer) {
        window.clearTimeout(debounceTimer);
        debounceTimer = null;
      }
      recomputeAndRender();
      flashToast(t.loadedShared);
    }).catch((err) => {
      if (userEdited) return;
      shareNotice = `${t.shareErrorPrefix}${err?.message || String(err)}`;
      renderShareNotice();
    });
  }
}

document.querySelectorAll('[data-mermaid-editor-mount]').forEach(mountEditor);
