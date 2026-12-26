import crossToolReport from '../../../benchmarks/cross-tool/results/report.json' with { type: 'json' };

export { crossToolReport };

/**
 * Host `origin/dev` commit from which the pinned Docker image was built.
 * Inside a detached Git worktree container, `.git` points to a host path so
 * `run-benchmark.mjs` records `environment.gitSha: null`.
 */
export const CROSS_TOOL_SOURCE_COMMIT = 'f014257c4';

export const CROSS_TOOL_ORDER = ['archify', 'mermaid', 'd2', 'graphviz', 'plantuml'];

export const CROSS_TOOL_LABELS = {
  archify: { en: 'Archify', zh: 'Archify' },
  mermaid: { en: 'Mermaid CLI', zh: 'Mermaid CLI' },
  d2: { en: 'D2', zh: 'D2' },
  graphviz: { en: 'Graphviz (dot)', zh: 'Graphviz (dot)' },
  plantuml: { en: 'PlantUML', zh: 'PlantUML' },
};

const shortVersion = (tool, raw) => {
  if (!raw) return '—';
  if (tool === 'archify') return raw.replace(/^archify\s+/, 'v');
  if (tool === 'mermaid') return `mmdc ${raw}`;
  if (tool === 'graphviz') {
    const match = raw.match(/version\s+([0-9.]+)/i);
    return match ? `dot ${match[1]}` : raw;
  }
  if (tool === 'plantuml') {
    const match = raw.match(/version\s+([0-9.]+)/i);
    return match ? match[1] : raw;
  }
  return raw;
};

export const crossToolSummaryRows = CROSS_TOOL_ORDER.map(tool => {
  const s = crossToolReport.summary[tool];
  if (!s) throw new Error(`Missing benchmark summary for tool: ${tool}`);
  const runs = crossToolReport.runs.filter(run => run.tool === tool);
  const okRuns = runs.filter(run => run.status === 'ok');
  const sum = getter => okRuns.reduce((total, run) => total + (getter(run) ?? 0), 0);
  const renderTimes = okRuns.map(run => run.renderMs).filter(Number.isFinite);
  return {
    tool,
    label: CROSS_TOOL_LABELS[tool],
    rawVersion: s.version || '—',
    version: shortVersion(tool, s.version),
    passed: s.passed,
    total: s.total,
    equivalencePassed: s.equivalencePassed,
    avgRenderMs: s.avgRenderMs,
    minRenderMs: renderTimes.length ? Math.min(...renderTimes) : null,
    maxRenderMs: renderTimes.length ? Math.max(...renderTimes) : null,
    avgSvgBytes: s.avgSvgBytes,
    avgSvgKb: s.avgSvgBytes === null ? null : Math.round((s.avgSvgBytes / 1024) * 10) / 10,
    avgProperCrossings: s.avgProperCrossings,
    crossingsTotal: sum(run => run.metrics?.edgeCrossings?.properCrossings),
    avgTextOverlaps: s.avgTextOverlaps,
    overlapsTotal: sum(run => run.metrics?.textBoxOverlaps),
    avgClippingCount: s.avgClippingCount,
    clipsTotal: sum(run => run.metrics?.clippingCount),
    minProjectedFontDesktopPx: s.minProjectedFontDesktopPx,
    avgProjectedFontDesktopPx: s.avgProjectedFontDesktopPx,
    avgCanvasUtilization: s.avgCanvasUtilization,
    foreignObjectTasks: okRuns.filter(run => (run.metrics?.unmeasuredForeignObjectTexts ?? 0) > 0).length,
    foreignObjectTotal: sum(run => run.metrics?.unmeasuredForeignObjectTexts),
    comparedEdgesTotal: sum(run => run.metrics?.edgeCrossings?.comparedEdges),
    totalEdges: runs.reduce((total, run) => total + (run.edgeCount ?? 0), 0),
    nonFullParityTasks: runs
      .filter(run => run.workloadParity && run.workloadParity !== 'full')
      .map(run => run.taskId),
  };
});

const taskMap = new Map();
for (const run of crossToolReport.runs) {
  if (!taskMap.has(run.taskId)) {
    taskMap.set(run.taskId, {
      taskId: run.taskId,
      diagramFamily: run.diagramFamily,
      difficulty: run.difficulty,
      nodeCount: run.nodeCount,
      edgeCount: run.edgeCount,
      runs: {},
    });
  }
  taskMap.get(run.taskId).runs[run.tool] = run;
}

export const crossToolTasks = [...taskMap.values()].sort((a, b) => a.taskId.localeCompare(b.taskId));
export const crossToolTotalRuns = crossToolReport.runs.length;
export const crossToolPassedRuns = crossToolReport.runs.filter(run => run.status === 'ok').length;
export const crossToolEquivRuns = crossToolReport.runs.filter(run => run.equivalenceOk).length;
export const crossToolRunDate = crossToolReport.generatedAt.slice(0, 10);
export const crossToolTotalEdgesPerTool = crossToolSummaryRows[0]?.totalEdges ?? 0;

export const crossToolSummaryByTool = Object.fromEntries(crossToolSummaryRows.map(row => [row.tool, row]));

export const crossToolHeadingText = lang =>
  lang === 'zh'
    ? '五引擎横向几何基准实测（12 项等价任务）'
    : '5-Tool Cross-Engine Geometric Benchmark (12 Equivalent Tasks)';

export function crossToolKpis(lang) {
  const archify = crossToolSummaryByTool.archify;
  const graphviz = crossToolSummaryByTool.graphviz;
  const plantuml = crossToolSummaryByTool.plantuml;
  const mermaid = crossToolSummaryByTool.mermaid;
  const totalRuns = `${crossToolPassedRuns} / ${crossToolTotalRuns}`;
  return lang === 'zh'
    ? [
        {
          value: totalRuns,
          label: '五引擎真实实跑通过',
          sub: `12 任务 × 5 引擎 · ${crossToolEquivRuns}/${crossToolTotalRuns} 等价校验`,
        },
        {
          value: `${archify.overlapsTotal} / ${archify.clipsTotal}`,
          label: 'Archify 重叠 / 裁切',
          sub: `0 个未测 foreignObject · ${archify.crossingsTotal} 处交叉`,
        },
        {
          value: `${plantuml.crossingsTotal} / ${plantuml.totalEdges}`,
          label: 'PlantUML 交叉边（最优）',
          sub: `12 任务零交叉 · 均字号 ${plantuml.avgProjectedFontDesktopPx} px / ${plantuml.avgSvgKb} KB`,
        },
        {
          value: `${graphviz.avgRenderMs} ms`,
          label: 'Graphviz 均耗（最快）',
          sub: `均大小 ${graphviz.avgSvgKb} KB · Mermaid 含 ${mermaid.foreignObjectTotal} 个未测 HTML 标签`,
        },
      ]
    : [
        {
          value: totalRuns,
          label: 'Real 5-tool runs passed',
          sub: `12 tasks × 5 engines · ${crossToolEquivRuns}/${crossToolTotalRuns} equiv`,
        },
        {
          value: `${archify.overlapsTotal} / ${archify.clipsTotal}`,
          label: 'Archify overlaps / clips',
          sub: `0 unmeasured foreignObject · ${archify.crossingsTotal} crossings`,
        },
        {
          value: `${plantuml.crossingsTotal} / ${plantuml.totalEdges}`,
          label: 'PlantUML crossings (best)',
          sub: `Zero across 12 tasks · ${plantuml.avgProjectedFontDesktopPx}px / ${plantuml.avgSvgKb} KB`,
        },
        {
          value: `${graphviz.avgRenderMs} ms`,
          label: 'Graphviz avg render (fastest)',
          sub: `${graphviz.avgSvgKb} KB SVG · Mermaid: ${mermaid.foreignObjectTotal} unmeasured HTML labels`,
        },
      ];
}
