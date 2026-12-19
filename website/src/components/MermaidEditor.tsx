import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { parseMermaidToArchify } from '../lib/mermaid-to-archify.mjs';
import { MERMAID_PRESETS } from '../lib/mermaid-presets.mjs';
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

interface ParsedOk {
  ok: true;
  diagramType: string;
  sourceType: string;
  diagram: any;
  warnings: string[];
  stats: Record<string, number>;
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

export default function MermaidEditor({ lang = 'en', startHref: startHrefProp }: Props) {
  const t = COPY[lang] || COPY.en;
  const [activePresetId, setActivePresetId] = useState(MERMAID_PRESETS[0].id);
  const [source, setSource] = useState(MERMAID_PRESETS[0].code);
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
  const [copyFallbackJson, setCopyFallbackJson] = useState<string | null>(null);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const copyFallbackRef = useRef<HTMLTextAreaElement | null>(null);
  const diagramGenRef = useRef(0);
  const dragRef = useRef<{ active: boolean; startX: number; startY: number; origX: number; origY: number }>({
    active: false, startX: 0, startY: 0, origX: 0, origY: 0,
  });

  const flashToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((curr) => (curr === msg ? null : curr)), 2200);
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

  // Sync with site navbar theme toggle.
  useEffect(() => {
    const handler = (ev: Event) => {
      const next = (ev as CustomEvent)?.detail?.theme;
      if (next === 'dark' || next === 'light') setTheme(next);
    };
    window.addEventListener('archify:themechange', handler);
    return () => window.removeEventListener('archify:themechange', handler);
  }, []);

  // Parse Mermaid -> Archify IR -> Render with native Archify engine.
  const result: RenderState = useMemo(() => {
    const presetMeta = MERMAID_PRESETS.find((p) => p.id === activePresetId);
    const title = presetMeta ? (lang === 'zh' ? presetMeta.labelZh : presetMeta.labelEn) : 'Mermaid Diagram';
    let parsed: ParseResult;
    try {
      parsed = parseMermaidToArchify(source, { title }) as ParseResult;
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
  }, [source, activePresetId, lang, visualPreset]);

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

  const handleLoadPreset = (presetId: string) => {
    const p = MERMAID_PRESETS.find((item) => item.id === presetId);
    if (!p) return;
    setActivePresetId(p.id);
    setSource(p.code);
    setSelectedId(null);
  };

  const handleDownloadSvg = () => {
    const svg = stageRef.current?.querySelector('svg');
    if (!svg) return;
    const standalone = buildStandaloneSvg(svg, { theme, preset: visualPreset });
    triggerDownload(`archify-${activePresetId}.svg`, standalone, 'image/svg+xml;charset=utf-8');
    flashToast(t.downloadedSvg);
  };

  const handleExportExcalidraw = () => {
    const svg = stageRef.current?.querySelector('svg');
    if (!svg) return;
    try {
      const scene = exportDiagramToExcalidraw(svg, { theme, preset: visualPreset });
      triggerDownload(
        `archify-${activePresetId}.excalidraw`,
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
    setCopyFallbackJson(null);
  }, [result.diagram]);

  useEffect(() => {
    if (copyFallbackJson && copyFallbackRef.current) {
      copyFallbackRef.current.focus();
      copyFallbackRef.current.select();
    }
  }, [copyFallbackJson]);

  const handleCopyJson = async () => {
    if (!result.diagram) return;
    const gen = diagramGenRef.current;
    const jsonText = JSON.stringify(result.diagram, null, 2);
    try {
      await navigator.clipboard.writeText(jsonText);
      if (diagramGenRef.current !== gen) return;
      setCopyFallbackJson(null);
      flashToast(t.copiedJson);
    } catch {
      if (diagramGenRef.current !== gen) return;
      let copied = false;
      const ta = document.createElement('textarea');
      ta.value = jsonText;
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
        setCopyFallbackJson(null);
        flashToast(t.copiedJson);
      } else {
        setCopyFallbackJson(jsonText);
        flashToast(t.copyFailed);
      }
    }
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

  const startHref = startHrefProp || (lang === 'zh' ? '/zh/start' : '/start');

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
            disabled={!result.ok}
            onClick={handleCopyJson}
          >
            {t.copyJson}
          </button>
          <button
            type="button"
            className="me-pill-btn"
            disabled={!result.ok}
            onClick={handleExportExcalidraw}
          >
            {t.exportExcalidraw}
          </button>
          <button
            type="button"
            className="me-pill-btn me-pill-btn--primary"
            disabled={!result.ok}
            onClick={handleDownloadSvg}
          >
            {t.downloadSvg}
          </button>
        </div>
      </div>

      <div className="me-split">
        <div className="me-pane-left">
          <div className="me-pane-head">
            <span>{t.inputLabel}</span>
            <span>{result.ok ? result.parsed.diagramType : result.phase === 'parse' ? result.parsed.detectedType || 'mermaid' : result.parsed.diagramType}</span>
          </div>

          <div className="me-preset-strip" role="group" aria-label="Starter presets">
            {MERMAID_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className="me-preset-chip"
                aria-pressed={activePresetId === preset.id}
                onClick={() => handleLoadPreset(preset.id)}
              >
                <strong>{lang === 'zh' ? preset.labelZh : preset.labelEn}</strong>
                <span>{lang === 'zh' ? preset.descZh : preset.descEn}</span>
              </button>
            ))}
          </div>

          <textarea
            className="me-textarea"
            value={source}
            onChange={(ev) => {
              setSource(ev.target.value);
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
              <>
                <span>{t.statsPrefix} ({result.parsed.diagramType}): {statsSummary}</span>
                {result.parsed.warnings.length > 0 && (
                  <div style={{ marginTop: '0.2rem', opacity: 0.85 }}>
                    {t.warningsPrefix} {result.parsed.warnings[0]}
                  </div>
                )}
              </>
            ) : (
              <span>{t.supportedNote}</span>
            )}
            {copyFallbackJson && (
              <textarea
                ref={copyFallbackRef}
                className="me-textarea"
                readOnly
                aria-label={t.copyJson}
                value={copyFallbackJson}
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
