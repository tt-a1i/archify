// Pure browser-safe (and Node-safe) assembler for standalone Archify editable HTML.
// Reuses Archify's own applyTemplate, renderCards, and withElementDetails so the
// /mermaid-editor preview iframe and downloaded .html stay faithful to CLI exports.
import { applyTemplate, esc, renderCards } from '../../../archify/renderers/shared/utils.mjs';
import { withElementDetails } from '../../../archify/renderers/shared/element-details.mjs';

export const VIEWER_TEMPLATE_PATH = 'mermaid-editor/viewer-template.html';

export const EDIT_MODE_BY_TYPE = Object.freeze({
  workflow: 'movable',
  lifecycle: 'movable',
  sequence: 'labels',
  erd: 'movable',
  class: 'movable',
  timeline: 'labels',
});

const ALLOWED_THEMES = new Set(['dark', 'light']);
const SAFE_PRESET_RE = /^[a-z0-9-]+$/;
const SVG_NS = 'http://www.w3.org/2000/svg';
const FORBIDDEN_SVG_RE = /<script\b|<\/script|<foreignObject\b|<[^>]*(?:\son[a-z]+\s*=|\b(?:href|xlink:href)\s*=\s*["']?\s*javascript\s*:)/i;

export function resolveDirectEditMode(diagramType) {
  if (!Object.hasOwn(EDIT_MODE_BY_TYPE, diagramType)) {
    throw new Error(`Unsupported editable HTML diagram type: ${String(diagramType)}`);
  }
  return EDIT_MODE_BY_TYPE[diagramType];
}

export function neutralizeClosingScriptTags(value) {
  return String(value ?? '').replace(/<\/script/gi, '<\\/script');
}

function normalizeLocale(locale) {
  return locale === 'zh' || locale === 'zh-CN' ? 'zh-CN' : 'en';
}

function normalizeTheme(theme) {
  return ALLOWED_THEMES.has(theme) ? theme : 'dark';
}

function normalizePreset(preset) {
  const value = String(preset ?? '').trim();
  return SAFE_PRESET_RE.test(value) ? value : 'signal-flow';
}

export function sanitizeEditableSvg(svgMarkup, { diagramType } = {}) {
  if (typeof svgMarkup !== 'string') {
    throw new Error('Editable HTML requires an SVG markup string.');
  }
  const trimmed = svgMarkup.trim().replace(/^<\?xml[^>]*\?>\s*/i, '');
  if (!trimmed.startsWith('<svg') || !trimmed.endsWith('</svg>')) {
    throw new Error('Editable HTML requires a single root <svg> element.');
  }
  if (FORBIDDEN_SVG_RE.test(trimmed)) {
    throw new Error('Editable HTML rejected unsafe markup inside SVG.');
  }
  const openTagMatch = trimmed.match(/^<svg\b[^>]*>/);
  if (!openTagMatch) {
    throw new Error('Editable HTML could not parse <svg> opening tag.');
  }
  const openTag = openTagMatch[0];
  const xmlnsMatch = openTag.match(/\bxmlns\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
  if (xmlnsMatch) {
    const ns = xmlnsMatch[1] ?? xmlnsMatch[2];
    if (ns !== SVG_NS) {
      throw new Error(`Editable HTML rejected invalid SVG namespace: ${ns}`);
    }
  }
  let nextOpenTag = openTag;
  if (!xmlnsMatch) {
    nextOpenTag = nextOpenTag.replace(/^<svg\b/, `<svg xmlns="${SVG_NS}"`);
  }
  if (diagramType && !/\bdata-diagram-type\s*=/.test(nextOpenTag)) {
    nextOpenTag = nextOpenTag.replace(/^<svg\b/, `<svg data-diagram-type="${esc(diagramType)}"`);
  }
  // Enforce sequence timeline lock even if a caller passes a synthetic SVG without the attribute.
  if (diagramType === 'sequence' && !/\bdata-sequence-column-fit\s*=/.test(nextOpenTag)) {
    nextOpenTag = nextOpenTag.replace(/^<svg\b/, '<svg data-sequence-column-fit="spread"');
  }
  return nextOpenTag + trimmed.slice(openTag.length);
}

function summarizeCounts(diagram, diagramType, isZh) {
  if (diagramType === 'workflow') {
    const nodes = Array.isArray(diagram?.nodes) ? diagram.nodes.length : 0;
    const edges = Array.isArray(diagram?.edges) ? diagram.edges.length : 0;
    const lanes = Array.isArray(diagram?.lanes) ? diagram.lanes.length : 0;
    return isZh
      ? `${nodes} 个节点 · ${edges} 条连线 · ${lanes} 条泳道`
      : `${nodes} nodes · ${edges} edges · ${lanes} lanes`;
  }
  if (diagramType === 'sequence') {
    const participants = Array.isArray(diagram?.participants) ? diagram.participants.length : 0;
    const messages = Array.isArray(diagram?.messages) ? diagram.messages.length : 0;
    const segments = Array.isArray(diagram?.segments) ? diagram.segments.length : 0;
    return isZh
      ? `${participants} 个参与者 · ${messages} 条消息 · ${segments} 个分段`
      : `${participants} participants · ${messages} messages · ${segments} segments`;
  }
  if (diagramType === 'erd') {
    const entities = Array.isArray(diagram?.entities) ? diagram.entities.length : 0;
    const relationships = Array.isArray(diagram?.relationships) ? diagram.relationships.length : 0;
    return isZh
      ? `${entities} 个实体 · ${relationships} 条关系`
      : `${entities} entities · ${relationships} relationships`;
  }
  if (diagramType === 'class') {
    const types = Array.isArray(diagram?.types) ? diagram.types.length : 0;
    const relationships = Array.isArray(diagram?.relationships) ? diagram.relationships.length : 0;
    return isZh
      ? `${types} 个类型 · ${relationships} 条关系`
      : `${types} types · ${relationships} relationships`;
  }
  if (diagramType === 'timeline') {
    const events = Array.isArray(diagram?.events) ? diagram.events.length : 0;
    const lanes = Array.isArray(diagram?.lanes) ? diagram.lanes.length : 0;
    return isZh
      ? `${events} 个事件${lanes ? ` · ${lanes} 条泳道` : ''}`
      : `${events} events${lanes ? ` · ${lanes} lanes` : ''}`;
  }
  const states = Array.isArray(diagram?.states) ? diagram.states.length : 0;
  const transitions = Array.isArray(diagram?.transitions) ? diagram.transitions.length : 0;
  return isZh
    ? `${states} 个状态 · ${transitions} 条迁移`
    : `${states} states · ${transitions} transitions`;
}

export function buildEditableHtmlCards({
  diagram,
  diagramType,
  theme = 'dark',
  preset = 'signal-flow',
  locale = 'en',
}) {
  if (Array.isArray(diagram?.cards) && diagram.cards.length > 0) {
    return diagram.cards;
  }
  const isZh = normalizeLocale(locale) === 'zh-CN';
  const mode = resolveDirectEditMode(diagramType);
  const summary = summarizeCounts(diagram, diagramType, isZh);
  const safeTheme = normalizeTheme(theme);
  const safePreset = normalizePreset(preset);

  if (isZh) {
    return [
      {
        dot: 'dot-cyan',
        title: '图表概览',
        items: [
          `原生引擎：${diagramType}`,
          `结构统计：${summary}`,
          `默认外观：${safePreset} · ${safeTheme}`,
        ],
      },
      {
        dot: 'dot-emerald',
        title: mode === 'movable' ? '离线 Direct Edit（movable 模式）' : '离线 Direct Edit（labels 模式）',
        items: mode === 'movable'
          ? [
            '按 Shift+E 进入直接编辑，可拖拽节点并自动吸附对齐参考线。',
            '支持 Shift 框选多节点、双击改字、撤销/重做及 Save（Ctrl/⌘+S）保存 HTML。',
            '随时切换 8 套预设、明暗主题，或导出 SVG 与 .excalidraw。',
          ]
          : [
            '按 Shift+E 进入 labels 编辑模式，可修改消息与参与者文字并切换配色。',
            '为保持时序柱列顺序与可读性，时间线列位置保持锁定。',
            '支持点击高亮追踪、明暗主题、8 套预设与 .excalidraw 导出。',
          ],
      },
      {
        dot: 'dot-violet',
        title: '单文件离线可携带',
        items: [
          '由 Archify 浏览器引擎本地生成，零服务端上传。',
          '直接双击即可用 file:// 离线打开、分享与演示。',
          '完整 10 图型与代码架构诊断见 archify.si/zh/mermaid-editor。',
        ],
      },
    ];
  }

  return [
    {
      dot: 'dot-cyan',
      title: 'Diagram Summary',
      items: [
        `Native engine: ${diagramType}`,
        `Topology: ${summary}`,
        `Initial appearance: ${safePreset} · ${safeTheme}`,
      ],
    },
    {
      dot: 'dot-emerald',
      title: mode === 'movable' ? 'Offline Direct Edit (movable)' : 'Offline Direct Edit (labels)',
      items: mode === 'movable'
        ? [
          'Press Shift+E to drag nodes with magnetic alignment snap guides.',
          'Supports Shift-drag multi-select, inline label edit, undo/redo, and Save (Ctrl/⌘+S) HTML.',
          'Switch all 8 presets, dark/light themes, or export SVG and .excalidraw.',
        ]
        : [
          'Press Shift+E to edit participant and message labels inline.',
          'Timeline columns remain locked (labels mode) to preserve sequence order.',
          'Supports click-to-trace, dark/light themes, 8 presets, and .excalidraw export.',
        ],
    },
    {
      dot: 'dot-violet',
      title: 'Standalone Portable HTML',
      items: [
        'Assembled locally in your browser with zero server upload.',
        'Open directly via file:// offline to present, edit, or share.',
        'Full 10 diagram types & source diagnosis at archify.si/mermaid-editor.',
      ],
    },
  ];
}

function applyInitialTheme(html, theme) {
  const safeTheme = normalizeTheme(theme);
  let out = html.replace(
    /(<html\b[^>]*\bdata-theme=")(?:dark|light)(")/,
    (_match, prefix, suffix) => `${prefix}${safeTheme}${suffix}`,
  );
  // Seed both the boot script and Archify.theme.resolveInitial() fallback with the exported theme,
  // while keeping ?theme= query param and user-toggled localStorage preferences working.
  out = out.replace(
    'var theme=null;',
    () => `var theme=${JSON.stringify(safeTheme)};`,
  );
  out = out.replace(
    "return window.matchMedia('(prefers-color-scheme: light)').matches?'light':'dark';",
    () => `return ${JSON.stringify(safeTheme)};`,
  );
  return out;
}

function buildPreviewBridgeScript({ autoEnterEdit = true } = {}) {
  const enterCall = autoEnterEdit
    ? 'if(window.Archify&&window.Archify.directEdit&&!window.Archify.directEdit.active()){window.Archify.directEdit.toggle();}'
    : '';
  // Preview-iframe only: template.html hides #btn-direct-edit when window.self !== window.top.
  // Also handles live theme/preset updates via postMessage without reloading srcdoc (preserving
  // Direct Edit drags, label edits, and undo history). Downloaded HTML never includes this script.
  return `<script data-archify-preview-bridge>(function(){try{var btn=document.getElementById('btn-direct-edit');var svg=document.querySelector('.diagram-container > svg');if(btn&&svg&&svg.querySelector('g[data-node-id]')){btn.hidden=false;${enterCall}}window.addEventListener('message',function(ev){if(ev.source!==window.parent)return;var msg=ev.data;if(!msg||msg.type!=='archify-preview-appearance')return;if((msg.theme==='dark'||msg.theme==='light')&&document.documentElement.getAttribute('data-theme')!==msg.theme&&window.Archify&&Archify.theme&&typeof Archify.theme.toggle==='function'){Archify.theme.toggle();}if(typeof msg.preset==='string'&&/^[a-z0-9-]+$/.test(msg.preset)&&window.Archify&&Archify.preset&&typeof Archify.preset.apply==='function'){Archify.preset.apply(msg.preset);}});}catch(_){}})();</script>`;
}

export function assembleEditableHtml({
  templateHtml,
  svg,
  diagram,
  diagramType,
  title,
  subtitle = '',
  theme = 'dark',
  preset = 'signal-flow',
  locale = 'en',
  preview = false,
  autoEnterEdit = true,
}) {
  if (typeof templateHtml !== 'string' || !templateHtml.trim()) {
    throw new Error('Editable HTML requires a non-empty viewer template.');
  }
  const resolvedType = diagramType || diagram?.diagram_type;
  const editMode = resolveDirectEditMode(resolvedType);
  const resolvedLocale = normalizeLocale(locale);
  const safeTheme = normalizeTheme(theme);
  const safePreset = normalizePreset(preset);
  const safeTitle = String(title ?? '').trim() || (resolvedLocale === 'zh-CN' ? '自定义 Mermaid 图表' : 'Custom Mermaid Diagram');
  const safeSubtitle = typeof subtitle === 'string' && subtitle.trim()
    ? subtitle.trim()
    : (resolvedLocale === 'zh-CN'
      ? `由 Archify 原生 ${resolvedType} 引擎生成 · 直接编辑模式：${editMode}（按 Shift+E）`
      : `Rendered by Archify native ${resolvedType} engine · Direct Edit: ${editMode} (Shift+E)`);

  const sanitizedSvg = sanitizeEditableSvg(svg, { diagramType: resolvedType });
  const enrichedSvg = withElementDetails(sanitizedSvg, resolvedType, diagram || null);
  const cards = buildEditableHtmlCards({
    diagram,
    diagramType: resolvedType,
    theme: safeTheme,
    preset: safePreset,
    locale: resolvedLocale,
  });

  // Neutralize any literal closing script tag in template replacements just in case.
  let html = applyTemplate(templateHtml, {
    title: safeTitle,
    subtitle: safeSubtitle,
    svg: enrichedSvg,
    cards: renderCards(cards),
    locale: resolvedLocale,
    visualPreset: safePreset,
    diagramButton: false,
    feedbackLinks: true,
    returnLink: null,
    sourceEvidence: null,
    explanations: null,
    payloads: null,
  });

  html = applyInitialTheme(html, safeTheme);

  // Guard embedded JSON blocks against any unexpected </script sequence.
  html = html.replace(
    /(<script\b[^>]*type="application\/json"[^>]*>)([\s\S]*?)(<\/script>)/gi,
    (_match, open, body, close) => `${open}${neutralizeClosingScriptTags(body)}${close}`,
  );

  if (preview) {
    const bridge = buildPreviewBridgeScript({ autoEnterEdit });
    if (!/<\/body>/i.test(html)) {
      throw new Error('Viewer template missing closing </body> tag.');
    }
    html = html.replace(/<\/body>/i, (closingTag) => `${bridge}\n${closingTag}`);
  }

  return html;
}
