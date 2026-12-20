import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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

interface Props {
  lang?: 'en' | 'zh';
  startHref?: string;
}

interface SelectionInfo {
  id: string;
  label: string;
  incoming: string[];
  outgoing: string[];
}

interface ShortenedLabelEntry {
  kind: string;
  id: string;
  original: string;
  displayed: string;
  disambiguated?: boolean;
}

interface DirectionTransformEntry {
  from: string;
  to: string;
  reason: string;
}

interface OmittedAnnotationEntry {
  line: number;
  kind: string;
  text: string;
}

interface UnsupportedSyntaxEntry {
  line: number;
  text: string;
  reason: string;
}

interface ConversionReport {
  preserved: Record<string, number>;
  transformedDirections: DirectionTransformEntry[];
  undirectedEdges: number;
  shortenedLabels: ShortenedLabelEntry[];
  omittedAnnotations: OmittedAnnotationEntry[];
  unsupportedSyntax: UnsupportedSyntaxEntry[];
  isLossy: boolean;
}

interface ParsedOk {
  ok: true;
  diagramType: string;
  sourceType: string;
  diagram: any;
  warnings: string[];
  stats: Record<string, number>;
  report: ConversionReport;
}

interface ParsedErr {
  ok: false;
  code: string;
  error: string;
  line: number | null;
  detectedType: string | null;
  hint: string | null;
  supportedTypes: string[];
}

type ParseResult = ParsedOk | ParsedErr;

type RenderState =
  | { ok: true; parsed: ParsedOk; svg: string; diagram: any; error: null }
  | { ok: false; phase: 'parse'; parsed: ParsedErr; svg: ''; error: string; diagram: null }
  | { ok: false; phase: 'render'; parsed: ParsedOk; svg: ''; error: string; diagram: any };

const PRESET_LABELS: Record<string, { en: string; zh: string }> = {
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
    lossyExportConfirm: (details: string) =>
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
    exportExcalidraw: 'Export .excalidraw',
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
    ctaText: 'Need all 10 diagram types, 8-language codebase analysis, offline Shift+E HTML editing, or CLI .pptx decks?',
    ctaLink: 'Install Archify Skill →',
    placeholder: 'Paste flowchart, sequenceDiagram, or stateDiagram-v2 here…',
    parseErrorTitle: 'Unsupported or invalid Mermaid syntax',
    renderErrorTitle: 'Archify layout engine could not render this graph',
    supportedNote: 'Browser supports: flowchart / graph, sequenceDiagram, stateDiagram-v2',
    statsPrefix: 'Rendered with native Archify',
    reportTitle: 'Conversion report',
    reportClean: 'Clean conversion',
    reportNotes: (n: number) => `${n} ${n === 1 ? 'note' : 'notes'}`,
    reportPreserved: 'Preserved topology',
    reportDirections: 'Transformed directions',
    reportUndirected: (n: number) => `${n} undirected link${n === 1 ? '' : 's'} rendered with directional flow arrows`,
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
    lossyExportConfirm: (details: string) =>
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
    exportExcalidraw: '导出 .excalidraw',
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
    ctaText: '需要全部 10 种图型、8 语言源码架构诊断、离线 Shift+E 画布微调或 CLI .pptx 演示稿？',
    ctaLink: '安装 Archify Skill →',
    placeholder: '在此粘贴 flowchart、sequenceDiagram 或 stateDiagram-v2…',
    parseErrorTitle: '暂不支持或存在语法问题',
    renderErrorTitle: 'Archify 原生布局引擎未能渲染此图',
    supportedNote: '浏览器当前支持：flowchart / graph、sequenceDiagram、stateDiagram-v2',
    statsPrefix: '已由原生 Archify 渲染',
    reportTitle: '转换报告',
    reportClean: '无损转换',
    reportNotes: (n: number) => `${n} 条提示`,
    reportPreserved: '保留拓扑统计',
    reportDirections: '方向转换',
    reportUndirected: (n: number) => `${n} 条无向连线已按工作流有向箭头渲染`,
    reportShortened: '已精简标签（完整原文已写入 JSON detail 字段）',
    reportDisambiguated: '已消歧',
    reportOmitted: '已忽略注解/指令',
    reportUnsupported: '已跳过不支持语法',
    reportWarnings: '全部转换提示',
    benchmarkLinkLabel: '查看精修 showcase 案例 →',
    fallbackLabel: '手动复制',
  },
};

function triggerDownload(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function buildAdjacency(diagram: any) {
  const labels = new Map<string, string>();
  const incoming = new Map<string, Set<string>>();
  const outgoing = new Map<string, Set<string>>();
  const addNode = (id: string, label: string) => {
    labels.set(id, label || id);
    if (!incoming.has(id)) incoming.set(id, new Set());
    if (!outgoing.has(id)) outgoing.set(id, new Set());
  };
  const addEdge = (from: string, to: string) => {
    if (!incoming.has(to)) incoming.set(to, new Set());
    if (!outgoing.has(from)) outgoing.set(from, new Set());
    outgoing.get(from)!.add(to);
    incoming.get(to)!.add(from);
  };

  if (diagram?.diagram_type === 'workflow') {
    for (const n of diagram.nodes || []) addNode(n.id, n.label);
    for (const e of diagram.edges || []) addEdge(e.from, e.to);
  } else if (diagram?.diagram_type === 'sequence') {
    for (const p of diagram.participants || []) addNode(p.id, p.label);
    for (const m of diagram.messages || []) addEdge(m.from, m.to);
  } else if (diagram?.diagram_type === 'lifecycle') {
    for (const s of diagram.states || []) addNode(s.id, s.label);
    for (const t of diagram.transitions || []) addEdge(t.from, t.to);
  }
  return { labels, incoming, outgoing };
}

function resolveNodeIdFromElement(target: EventTarget | null, svg: SVGSVGElement | null): string | null {
  if (!(target instanceof Element) || !svg) return null;
  let el: Element | null = target;
  while (el && el !== svg) {
    for (const attr of ['data-node-id', 'data-id', 'data-participant-id', 'data-state-id', 'data-focus-node']) {
      const val = el.getAttribute(attr);
      if (val) return val;
    }
    const id = el.getAttribute('id');
    if (id && /^(node|state|participant)-/.test(id)) {
      return id.replace(/^(node|state|participant)-/, '');
    }
    el = el.parentElement;
  }
  return null;
}

const RENDER_DEBOUNCE_MS = 180;

export default function MermaidEditor({ lang = 'en', startHref: startHrefProp }: Props) {
  const t = COPY[lang] || COPY.en;
  const initialPreset = MERMAID_PRESETS[0];
  const initialTitle = lang === 'zh' ? initialPreset.labelZh : initialPreset.labelEn;

  const [activePresetId, setActivePresetId] = useState<string | null>(initialPreset.id);
  const [docTitle, setDocTitle] = useState<string>(initialTitle);
  const [isDirty, setIsDirty] = useState(false);
  const [source, setSource] = useState(initialPreset.code);
  const [debouncedSource, setDebouncedSource] = useState(initialPreset.code);
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    if (typeof document !== 'undefined') {
      return document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
    }
    return 'dark';
  });
  const [visualPreset, setVisualPreset] = useState<string>('signal-flow');
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [shareNotice, setShareNotice] = useState<string | null>(null);
  const [copyFallbackText, setCopyFallbackText] = useState<string | null>(null);
  const [copyFallbackLabel, setCopyFallbackLabel] = useState<string>(t.fallbackLabel);
  const [reportOpen, setReportOpen] = useState(false);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const copyFallbackRef = useRef<HTMLTextAreaElement | null>(null);
  const diagramGenRef = useRef(0);
  const debounceRef = useRef<number | null>(null);
  const userEditedRef = useRef(false);
  const dragRef = useRef<{ active: boolean; startX: number; startY: number; origX: number; origY: number }>({
    active: false, startX: 0, startY: 0, origX: 0, origY: 0,
  });

  const flashToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((curr) => (curr === msg ? null : curr)), 2400);
  }, []);

  // Inject Archify's authentic SVG & preset stylesheet once on mount.
  useEffect(() => {
    const id = 'archify-editor-stage-styles';
    if (!document.getElementById(id)) {
      const style = document.createElement('style');
      style.id = id;
      style.textContent = ARCHIFY_STAGE_CSS;
      document.head.appendChild(style);
    }
  }, []);

  // Auto-hydrate shared diagram from URL fragment (#v1:...). Never throws on corrupt hash.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const hash = window.location.hash;
    if (!hash || !hash.startsWith('#v1:')) return;
    let cancelled = false;
    decodeShareFragment(hash).then((decoded) => {
      if (cancelled || userEditedRef.current) return;
      if (!decoded.ok) {
        setShareNotice(`${t.shareErrorPrefix}${decoded.error}`);
        return;
      }
      const { state } = decoded;
      const exactPreset = MERMAID_PRESETS.find((p) => p.code === state.source);
      setSource(state.source);
      setDebouncedSource(state.source);
      setActivePresetId(exactPreset ? exactPreset.id : null);
      setDocTitle(
        state.title
          || (exactPreset ? (lang === 'zh' ? exactPreset.labelZh : exactPreset.labelEn) : t.titlePlaceholder),
      );
      setIsDirty(false);
      if (state.theme === 'dark' || state.theme === 'light') {
        setTheme(state.theme);
      }
      if (state.preset && ARCHIFY_PRESETS.includes(state.preset)) {
        setVisualPreset(state.preset);
      }
      setSelectedId(null);
      setShareNotice(null);
      flashToast(t.loadedShared);
    }).catch((err: any) => {
      if (!cancelled) {
        setShareNotice(`${t.shareErrorPrefix}${err?.message || String(err)}`);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [lang, flashToast, t.loadedShared, t.shareErrorPrefix, t.titlePlaceholder]);

  // Sync with site navbar theme toggle.
  useEffect(() => {
    const handler = (ev: Event) => {
      const next = (ev as CustomEvent)?.detail?.theme;
      if (next === 'dark' || next === 'light') setTheme(next);
    };
    window.addEventListener('archify:themechange', handler);
    return () => window.removeEventListener('archify:themechange', handler);
  }, []);

  // Debounce live typing so expensive layouts never stall keystrokes.
  useEffect(() => {
    if (source === debouncedSource) return;
    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => {
      setDebouncedSource(source);
    }, RENDER_DEBOUNCE_MS);
    return () => {
      if (debounceRef.current) window.clearTimeout(debounceRef.current);
    };
  }, [source, debouncedSource]);

  const effectiveTitle = docTitle.trim() || t.titlePlaceholder;
  const exportSlug = useMemo(() => slugifyTitle(effectiveTitle), [effectiveTitle]);

  // Parse Mermaid -> Archify IR -> Render with native Archify engine.
  const result: RenderState = useMemo(() => {
    let parsed: ParseResult;
    try {
      parsed = parseMermaidToArchify(debouncedSource, { title: effectiveTitle }) as ParseResult;
    } catch (err: any) {
      parsed = {
        ok: false,
        code: 'PARSE_EXCEPTION',
        error: err?.message || String(err),
        line: null,
        detectedType: 'mermaid',
        hint: t.supportedNote,
        supportedTypes: ['flowchart', 'sequenceDiagram', 'stateDiagram-v2'],
      };
    }
    if (!parsed.ok) {
      return { ok: false as const, phase: 'parse' as const, parsed, svg: '' as const, error: parsed.error, diagram: null };
    }
    try {
      const rendered = renderArchifyDiagram(parsed.diagram, { preset: visualPreset, locale: lang });
      return {
        ok: true as const,
        parsed,
        svg: rendered.svg,
        diagram: rendered.diagram,
        error: null,
      };
    } catch (err: any) {
      return {
        ok: false as const,
        phase: 'render' as const,
        parsed,
        svg: '' as const,
        diagram: parsed.diagram,
        error: err?.message || String(err),
      };
    }
  }, [debouncedSource, effectiveTitle, lang, visualPreset, t.supportedNote]);

  // Auto-open the Conversion Report whenever materially lossy changes occur.
  useEffect(() => {
    if (!result.ok) return;
    const r = result.parsed.report;
    const hasMaterialLoss = r.shortenedLabels.length > 0
      || r.omittedAnnotations.length > 0
      || r.unsupportedSyntax.length > 0
      || r.undirectedEdges > 0;
    if (hasMaterialLoss) setReportOpen(true);
  }, [result]);

  const adjacency = useMemo(() => buildAdjacency(result.diagram), [result.diagram]);

  // Fit diagram nicely to viewport on preset or diagram type change.
  const fitToView = useCallback(() => {
    const vp = viewportRef.current;
    const svg = stageRef.current?.querySelector('svg');
    if (!vp || !svg) {
      setZoom(1);
      setPan({ x: 0, y: 0 });
      return;
    }
    const vb = svg.getAttribute('viewBox')?.split(/[\s,]+/).map(Number);
    const vw = vb && vb.length === 4 ? vb[2] : svg.getBoundingClientRect().width || 900;
    const vh = vb && vb.length === 4 ? vb[3] : svg.getBoundingClientRect().height || 500;
    const availW = Math.max(240, vp.clientWidth - 44);
    const availH = Math.max(240, vp.clientHeight - 44);
    const scale = Math.max(0.35, Math.min(1.15, Math.min(availW / vw, availH / vh)));
    setZoom(Number(scale.toFixed(2)));
    setPan({ x: 0, y: 0 });
  }, []);

  const parsedDiagramType = result.ok ? result.parsed.diagramType : null;
  useEffect(() => {
    if (result.ok) {
      const id = window.requestAnimationFrame(fitToView);
      return () => window.cancelAnimationFrame(id);
    }
  }, [result.ok, activePresetId, parsedDiagramType, fitToView]);

  // Apply upstream/downstream highlight classes directly onto rendered Archify SVG nodes & edges.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const svg = stage.querySelector('svg');
    if (!svg) return;
    svg.setAttribute('data-theme', theme);
    svg.setAttribute('data-preset', visualPreset);

    stage.classList.toggle('has-selection', Boolean(selectedId));
    const allTagged = svg.querySelectorAll('.me-dimmed, .me-focused');
    allTagged.forEach((el) => el.classList.remove('me-dimmed', 'me-focused'));
    const allButtons = svg.querySelectorAll('[role="button"][aria-pressed]');
    allButtons.forEach((el) => el.setAttribute('aria-pressed', 'false'));
    if (!selectedId) return;

    const relatedNodes = new Set<string>([selectedId]);
    adjacency.incoming.get(selectedId)?.forEach((n) => relatedNodes.add(n));
    adjacency.outgoing.get(selectedId)?.forEach((n) => relatedNodes.add(n));

    const nodeEls = svg.querySelectorAll('[data-node-id], [data-focus-node], [data-id]');
    nodeEls.forEach((el) => {
      const id = el.getAttribute('data-node-id') || el.getAttribute('data-focus-node') || el.getAttribute('data-id');
      if (!id) return;
      if (el.getAttribute('role') === 'button') {
        el.setAttribute('aria-pressed', id === selectedId ? 'true' : 'false');
      }
      if (relatedNodes.has(id)) el.classList.add('me-focused');
      else el.classList.add('me-dimmed');
    });

    const edgeEls = svg.querySelectorAll('[data-from][data-to], [data-edge-from][data-edge-to]');
    edgeEls.forEach((el) => {
      const from = el.getAttribute('data-from') || el.getAttribute('data-edge-from');
      const to = el.getAttribute('data-to') || el.getAttribute('data-edge-to');
      if (from === selectedId || to === selectedId) el.classList.add('me-focused');
      else el.classList.add('me-dimmed');
    });
  }, [selectedId, result.svg, adjacency, theme, visualPreset]);

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setSelectedId(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const selectionInfo: SelectionInfo | null = useMemo(() => {
    if (!selectedId || !adjacency.labels.has(selectedId)) return null;
    const incoming = [...(adjacency.incoming.get(selectedId) || [])].map((id) => adjacency.labels.get(id) || id);
    const outgoing = [...(adjacency.outgoing.get(selectedId) || [])].map((id) => adjacency.labels.get(id) || id);
    return { id: selectedId, label: adjacency.labels.get(selectedId) || selectedId, incoming, outgoing };
  }, [selectedId, adjacency]);

  const isRenderStale = source !== debouncedSource;

  const confirmLossyExport = useCallback(() => {
    if (!result.ok || isRenderStale) return false;
    const r = result.parsed.report;
    const parts: string[] = [];
    if (r.shortenedLabels.length) {
      parts.push(lang === 'zh' ? `${r.shortenedLabels.length} 个标签已精简` : `${r.shortenedLabels.length} shortened label(s)`);
    }
    if (r.undirectedEdges > 0) {
      parts.push(lang === 'zh' ? `${r.undirectedEdges} 条无向连线转为有向箭头` : `${r.undirectedEdges} undirected link(s) converted to directional arrows`);
    }
    if (r.omittedAnnotations.length) {
      parts.push(lang === 'zh' ? `${r.omittedAnnotations.length} 条注解已忽略` : `${r.omittedAnnotations.length} omitted annotation(s)`);
    }
    if (r.unsupportedSyntax.length) {
      parts.push(lang === 'zh' ? `${r.unsupportedSyntax.length} 行语法已跳过` : `${r.unsupportedSyntax.length} skipped line(s)`);
    }
    if (!parts.length) return true;
    return typeof window === 'undefined' ? true : window.confirm(t.lossyExportConfirm(parts.join(', ')));
  }, [result, isRenderStale, lang, t]);

  const handleLoadPreset = (presetId: string) => {
    const p = MERMAID_PRESETS.find((item) => item.id === presetId);
    if (!p) return;
    const nextTitle = lang === 'zh' ? p.labelZh : p.labelEn;
    if (isDirty && (source !== p.code || docTitle !== nextTitle) && typeof window !== 'undefined' && !window.confirm(t.unsavedConfirm)) {
      return;
    }
    userEditedRef.current = true;
    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    setActivePresetId(p.id);
    setDocTitle(nextTitle);
    setIsDirty(false);
    setSource(p.code);
    setDebouncedSource(p.code);
    setSelectedId(null);
    setReportOpen(false);
    setShareNotice(null);
  };

  const handleDownloadSvg = () => {
    if (!confirmLossyExport()) return;
    const svg = stageRef.current?.querySelector('svg');
    if (!svg) return;
    const standalone = buildStandaloneSvg(svg, { theme, preset: visualPreset });
    triggerDownload(`archify-${exportSlug}.svg`, standalone, 'image/svg+xml;charset=utf-8');
    flashToast(t.downloadedSvg);
  };

  const handleExportExcalidraw = () => {
    if (!confirmLossyExport()) return;
    const svg = stageRef.current?.querySelector('svg');
    if (!svg) return;
    try {
      const scene = exportDiagramToExcalidraw(svg, { theme, preset: visualPreset });
      triggerDownload(
        `archify-${exportSlug}.excalidraw`,
        `${JSON.stringify(scene, null, 2)}\n`,
        'application/json;charset=utf-8',
      );
      flashToast(t.exportedExcalidraw);
    } catch (err: any) {
      flashToast(`${t.exportFailed}${err?.message || String(err)}`);
    }
  };

  useEffect(() => {
    diagramGenRef.current += 1;
    setCopyFallbackText(null);
  }, [result.diagram]);

  useEffect(() => {
    if (copyFallbackText && copyFallbackRef.current) {
      copyFallbackRef.current.focus();
      copyFallbackRef.current.select();
    }
  }, [copyFallbackText]);

  const copyTextWithFallback = useCallback(async (text: string, successMsg: string, label: string, { staleOnDiagramChange = false } = {}) => {
    const gen = diagramGenRef.current;
    try {
      await navigator.clipboard.writeText(text);
      if (staleOnDiagramChange && diagramGenRef.current !== gen) return;
      setCopyFallbackText(null);
      flashToast(successMsg);
    } catch {
      if (staleOnDiagramChange && diagramGenRef.current !== gen) return;
      let copied = false;
      const ta = document.createElement('textarea');
      ta.value = text;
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
        setCopyFallbackText(null);
        flashToast(successMsg);
      } else {
        setCopyFallbackLabel(label);
        setCopyFallbackText(text);
        flashToast(t.copyFailed);
      }
    }
  }, [flashToast, t.copyFailed]);

  const handleCopyJson = async () => {
    if (!result.diagram || isRenderStale) return;
    await copyTextWithFallback(JSON.stringify(result.diagram, null, 2), t.copiedJson, t.copyJson, { staleOnDiagramChange: true });
  };

  const buildCurrentShareFragment = useCallback(async () => {
    const encoded = await encodeShareFragment({
      v: 1,
      source,
      preset: visualPreset,
      theme,
      title: effectiveTitle,
    });
    if (!encoded.ok) {
      setShareNotice(`${t.shareTooLargePrefix}${encoded.error}`);
      return null;
    }
    setShareNotice(null);
    return encoded.fragment;
  }, [source, visualPreset, theme, effectiveTitle, t.shareTooLargePrefix]);

  const handleCopyShareLink = async () => {
    const fragment = await buildCurrentShareFragment();
    if (!fragment) return;
    const base = typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname}`
      : (lang === 'zh' ? 'https://archify.si/zh/mermaid-editor' : ARCHIFY_EDITOR_URL);
    const url = buildShareUrl(base, fragment);
    await copyTextWithFallback(url, t.copiedLink, t.copyLink);
  };

  const handleCopyReadmeMarkdown = async () => {
    const fragment = await buildCurrentShareFragment();
    if (!fragment) return;
    const canonicalBase = lang === 'zh' ? 'https://archify.si/zh/mermaid-editor' : ARCHIFY_EDITOR_URL;
    const shareUrl = buildShareUrl(canonicalBase, fragment);
    const md = buildReadmeMarkdown({
      title: effectiveTitle,
      shareUrl,
      svgPath: `docs/archify-${exportSlug}.svg`,
    });
    await copyTextWithFallback(md, t.copiedReadme, t.copyReadme);
  };

  const onPointerDown = (ev: React.PointerEvent<HTMLDivElement>) => {
    if ((ev.target as Element)?.closest('.me-zoom-controls')) return;
    dragRef.current = { active: true, startX: ev.clientX, startY: ev.clientY, origX: pan.x, origY: pan.y };
  };
  const onPointerMove = (ev: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current.active) return;
    setPan({
      x: dragRef.current.origX + (ev.clientX - dragRef.current.startX),
      y: dragRef.current.origY + (ev.clientY - dragRef.current.startY),
    });
  };
  const onPointerUp = () => {
    dragRef.current.active = false;
  };
  const onStageClick = (ev: React.MouseEvent<HTMLDivElement>) => {
    if ((ev.target as Element)?.closest('.me-zoom-controls')) return;
    const svg = stageRef.current?.querySelector('svg') ?? null;
    const hit = resolveNodeIdFromElement(ev.target, svg);
    setSelectedId((curr) => (hit && curr !== hit ? hit : null));
  };
  const onStageKeyDown = (ev: React.KeyboardEvent<HTMLDivElement>) => {
    if (ev.key !== 'Enter' && ev.key !== ' ') return;
    const svg = stageRef.current?.querySelector('svg') ?? null;
    const hit = resolveNodeIdFromElement(ev.target, svg);
    if (!hit) return;
    ev.preventDefault();
    setSelectedId((curr) => (curr !== hit ? hit : null));
  };

  const statsSummary = result.ok && result.parsed.stats
    ? Object.entries(result.parsed.stats)
        .map(([k, v]) => `${v} ${k}`)
        .join(' · ')
    : '';

  const reportNoteCount = result.ok
    ? result.parsed.warnings.length
    : 0;

  const activePreset = activePresetId ? MERMAID_PRESETS.find((p) => p.id === activePresetId) : null;
  const startHref = startHrefProp || (lang === 'zh' ? '/zh/start' : '/start');
  const benchmarkCaseHref = lang === 'zh' ? '/zh/cases/mermaid-migration.workflow.html' : '/cases/mermaid-migration.workflow.html';

  return (
    <div className="me-shell" data-editor-theme={theme}>
      <div className="me-toolbar" role="toolbar" aria-label="Editor controls">
        <div className="me-toolbar-group">
          <button
            type="button"
            className="me-pill-btn"
            aria-pressed={theme === 'dark'}
            onClick={() => setTheme('dark')}
          >
            {t.themeDark}
          </button>
          <button
            type="button"
            className="me-pill-btn"
            aria-pressed={theme === 'light'}
            onClick={() => setTheme('light')}
          >
            {t.themeLight}
          </button>
          <label className="me-badge" style={{ gap: '0.45rem' }}>
            <span>{t.presetLabel}</span>
            <select
              className="me-select"
              value={visualPreset}
              aria-label={t.presetLabel}
              onChange={(ev) => setVisualPreset(ev.target.value)}
            >
              {ARCHIFY_PRESETS.map((preset) => (
                <option key={preset} value={preset}>
                  {PRESET_LABELS[preset]?.[lang] || preset}
                  {HAND_DRAWN_PRESETS.includes(preset) && !PRESET_LABELS[preset] ? ' (sketch)' : ''}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="me-toolbar-group">
          <button
            type="button"
            className="me-pill-btn"
            disabled={!source.trim()}
            onClick={handleCopyShareLink}
          >
            {t.copyLink}
          </button>
          <button
            type="button"
            className="me-pill-btn"
            disabled={!source.trim()}
            onClick={handleCopyReadmeMarkdown}
          >
            {t.copyReadme}
          </button>
          <button
            type="button"
            className="me-pill-btn"
            disabled={!result.ok || isRenderStale}
            onClick={handleCopyJson}
          >
            {t.copyJson}
          </button>
          <button
            type="button"
            className="me-pill-btn"
            disabled={!result.ok || isRenderStale}
            onClick={handleExportExcalidraw}
          >
            {t.exportExcalidraw}
          </button>
          <button
            type="button"
            className="me-pill-btn me-pill-btn--primary"
            disabled={!result.ok || isRenderStale}
            onClick={handleDownloadSvg}
          >
            {t.downloadSvg}
          </button>
        </div>
      </div>

      <div className="me-share-bar">
        <span>{t.sharePrivacy}</span>
        {shareNotice && (
          <span className="me-share-notice" role="status">
            {shareNotice}{' '}
            <button type="button" className="me-link-btn" onClick={() => setShareNotice(null)}>
              {t.dismiss}
            </button>
          </span>
        )}
      </div>

      <div className="me-split">
        <div className="me-pane-left">
          <div className="me-pane-head">
            <span>{t.inputLabel}</span>
            <span>
              {source !== debouncedSource ? `${t.updating} · ` : ''}
              {result.ok ? result.parsed.diagramType : result.phase === 'parse' ? result.parsed.detectedType || 'mermaid' : result.parsed.diagramType}
            </span>
          </div>

          <div className="me-doc-meta">
            <label className="me-doc-title-label">
              <span>{t.titleLabel}</span>
              <input
                type="text"
                className="me-title-input"
                value={docTitle}
                maxLength={120}
                placeholder={t.titlePlaceholder}
                aria-label={t.titleLabel}
                onChange={(ev) => {
                  userEditedRef.current = true;
                  setDocTitle(ev.target.value);
                  setIsDirty(true);
                }}
              />
            </label>
            <span className="me-file-hint">
              {!activePresetId ? <em className="me-custom-pill">{t.customBadge}</em> : null}
              <code>archify-{exportSlug}.svg</code>
            </span>
          </div>

          <div className="me-preset-strip" role="group" aria-label="Starter presets">
            {MERMAID_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className={`me-preset-chip${(preset as any).isBenchmark ? ' me-preset-chip--benchmark' : ''}`}
                aria-pressed={activePresetId === preset.id}
                onClick={() => handleLoadPreset(preset.id)}
              >
                <strong>{lang === 'zh' ? preset.labelZh : preset.labelEn}</strong>
                <span>{lang === 'zh' ? preset.descZh : preset.descEn}</span>
              </button>
            ))}
          </div>

          {(activePreset as any)?.isBenchmark && (
            <div className="me-benchmark-note">
              <span>
                {lang === 'zh' ? (activePreset as any).benchmarkNoteZh : (activePreset as any).benchmarkNoteEn}{' '}
                <a href={benchmarkCaseHref}>{t.benchmarkLinkLabel}</a>
              </span>
            </div>
          )}

          <textarea
            className="me-textarea"
            value={source}
            onChange={(ev) => {
              const next = ev.target.value;
              userEditedRef.current = true;
              setSource(next);
              setActivePresetId(null);
              setIsDirty(true);
              setSelectedId(null);
            }}
            spellCheck={false}
            placeholder={t.placeholder}
            aria-label={t.inputLabel}
          />

          {!result.ok && (
            <div className="me-error-box" role="alert">
              <strong>
                {result.phase === 'parse' ? t.parseErrorTitle : t.renderErrorTitle}
                {result.phase === 'parse' && result.parsed.line ? ` (line ${result.parsed.line})` : ''}
              </strong>
              <div>{result.error}</div>
              {result.phase === 'parse' && result.parsed.hint && (
                <div className="me-error-hint">{result.parsed.hint}</div>
              )}
              <div className="me-error-hint">{t.supportedNote}</div>
            </div>
          )}

          <div className="me-status-bar">
            {result.ok ? (
              <details
                className="me-report"
                open={reportOpen}
                onToggle={(ev) => setReportOpen((ev.currentTarget as HTMLDetailsElement).open)}
              >
                <summary className="me-report-summary">
                  <span>{t.statsPrefix} ({result.parsed.diagramType}): {statsSummary}</span>
                  <span className={`me-report-badge${result.parsed.report.isLossy ? ' me-report-badge--warn' : ''}`}>
                    {t.reportTitle}: {reportNoteCount > 0 ? t.reportNotes(reportNoteCount) : t.reportClean}
                  </span>
                </summary>
                <div className="me-report-body">
                  <div className="me-report-row">
                    <strong>{t.reportPreserved}:</strong> {statsSummary}
                  </div>
                  {result.parsed.report.transformedDirections.length > 0 && (
                    <div className="me-report-row">
                      <strong>{t.reportDirections}:</strong>{' '}
                      {result.parsed.report.transformedDirections.map((d) => `${d.from} → ${d.to}`).join(', ')}
                    </div>
                  )}
                  {result.parsed.report.undirectedEdges > 0 && (
                    <div className="me-report-row">
                      {t.reportUndirected(result.parsed.report.undirectedEdges)}
                    </div>
                  )}
                  {result.parsed.report.shortenedLabels.length > 0 && (
                    <div className="me-report-section">
                      <strong>{t.reportShortened} ({result.parsed.report.shortenedLabels.length}):</strong>
                      <ul>
                        {result.parsed.report.shortenedLabels.map((entry, idx) => (
                          <li key={`${entry.kind}-${entry.id}-${idx}`}>
                            <code>{entry.kind}</code>{' '}
                            <span>"{entry.original}"</span> → <strong>"{entry.displayed}"</strong>
                            {entry.disambiguated ? ` (${t.reportDisambiguated})` : ''}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {result.parsed.report.omittedAnnotations.length > 0 && (
                    <div className="me-report-section">
                      <strong>{t.reportOmitted} ({result.parsed.report.omittedAnnotations.length}):</strong>
                      <ul>
                        {result.parsed.report.omittedAnnotations.map((entry, idx) => (
                          <li key={`${entry.line}-${entry.kind}-${idx}`}>
                            Line {entry.line} (<code>{entry.kind}</code>): {entry.text}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {result.parsed.report.unsupportedSyntax.length > 0 && (
                    <div className="me-report-section">
                      <strong>{t.reportUnsupported} ({result.parsed.report.unsupportedSyntax.length}):</strong>
                      <ul>
                        {result.parsed.report.unsupportedSyntax.map((entry, idx) => (
                          <li key={`${entry.line}-${idx}`}>
                            Line {entry.line}: <code>{entry.text}</code> — {entry.reason}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {result.parsed.warnings.length > 0 && (
                    <div className="me-report-section">
                      <strong>{t.reportWarnings} ({result.parsed.warnings.length}):</strong>
                      <ul>
                        {result.parsed.warnings.map((w, idx) => (
                          <li key={idx}>{w}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              </details>
            ) : (
              <span>{t.supportedNote}</span>
            )}
            {copyFallbackText && (
              <textarea
                ref={copyFallbackRef}
                className="me-textarea me-fallback-textarea"
                readOnly
                aria-label={copyFallbackLabel}
                value={copyFallbackText}
                onFocus={(ev) => ev.currentTarget.select()}
              />
            )}
          </div>
        </div>

        <div className="me-pane-right">
          <div className="me-pane-head">
            <span>{t.outputLabel}</span>
            <span>{visualPreset} · {theme}</span>
          </div>

          <div
            ref={viewportRef}
            className="me-viewport"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerLeave={onPointerUp}
            onClick={onStageClick}
            onKeyDown={onStageKeyDown}
            onWheel={(ev) => {
              if (!ev.ctrlKey && !ev.metaKey) return;
              ev.preventDefault();
              setZoom((z) => Number(Math.max(0.25, Math.min(2.5, z + (ev.deltaY > 0 ? -0.1 : 0.1))).toFixed(2)));
            }}
          >
            {toast && <div className="me-toast" role="status">{toast}</div>}

            <div
              ref={stageRef}
              className="archify-stage"
              data-theme={theme}
              data-preset={visualPreset}
            >
              {result.ok ? (
                <div
                  className="me-stage-transform"
                  style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}
                  dangerouslySetInnerHTML={{ __html: result.svg }}
                />
              ) : (
                <div style={{ padding: '2rem', textAlign: 'center', opacity: 0.65, fontSize: '0.88rem' }}>
                  {result.error}
                </div>
              )}
            </div>

            <div className="me-zoom-controls" aria-label="Zoom controls">
              <button type="button" className="me-zoom-btn" onClick={() => setZoom((z) => Number(Math.max(0.25, z - 0.15).toFixed(2)))} aria-label="Zoom out">−</button>
              <span className="me-zoom-btn" style={{ cursor: 'default' }}>{Math.round(zoom * 100)}%</span>
              <button type="button" className="me-zoom-btn" onClick={() => setZoom((z) => Number(Math.min(2.5, z + 0.15).toFixed(2)))} aria-label="Zoom in">+</button>
              <button type="button" className="me-zoom-btn" onClick={fitToView}>{t.fit}</button>
            </div>
          </div>

          <div className="me-inspector">
            {selectionInfo ? (
              <>
                <span>
                  <strong>{selectionInfo.label}</strong>
                  {' · '}{t.upstream}: {selectionInfo.incoming.length ? selectionInfo.incoming.join(', ') : t.none}
                  {' · '}{t.downstream}: {selectionInfo.outgoing.length ? selectionInfo.outgoing.join(', ') : t.none}
                </span>
                <button type="button" className="me-pill-btn" onClick={() => setSelectedId(null)}>
                  {t.clearSelection}
                </button>
              </>
            ) : (
              <span>{t.clickHint}</span>
            )}
          </div>
        </div>
      </div>

      <div className="me-cta-strip">
        <span>{t.ctaText}</span>
        <a href={startHref}>{t.ctaLink}</a>
      </div>
    </div>
  );
}
