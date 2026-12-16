import { readabilityFailure, readabilityMetrics } from './readability-cost.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { createOwnedTempDirectory } from './owned-temp-directory.mjs';
import { checkRenderOutputHtml } from '../../scripts/check-render-output.mjs';
import { usesAutomaticLayout } from './automatic-layout.mjs';
import { renderDiagramHtml } from './cli.mjs';
import { throwDiagnosticError, withIsolatedDiagnosticRecording } from './diagnostics.mjs';
import { layoutReportFromSvg } from './layout-report.mjs';
import { rendererEnv } from './renderer-context.mjs';
import { NODE_COLLECTIONS } from './node-collections.mjs';
import { RELATIONSHIP_COLLECTIONS } from './diagram-semantics.mjs';

const round = n => Math.round(n * 100) / 100;

// Measure the final routed drawing, not the initial placement. Length is
// normalized by diagram size for scoring but reported in SVG coordinates.
export function compositionCost(svg, diagram, metrics) {
  const { nodes, edges, viewBox: [w, h] } = layoutReportFromSvg(svg, diagram.diagram_type);
  const aspect = w / h;
  const boxes = nodes.filter(n => Number.isFinite(n.x));
  const centers = new Map(boxes.map(n => [n.id, [n.x + n.width / 2, n.y + n.height / 2]]));
  const architecture = diagram.diagram_type === 'architecture';
  const bundles = new Map();
  let length = 0, bends = 0, direct = 0;
  for (const { from, to, points } of edges) {
    const priorBends = bends;
    let last;
    for (let i = 1; i < points.length; i++) {
      const x = points[i][0] - points[i - 1][0], y = points[i][1] - points[i - 1][1];
      if (!x && !y) continue;
      length += Math.hypot(x, y);
      if (last && last[0] * y !== last[1] * x) bends++;
      last = [x, y];
    }
    if (architecture) {
      const pair = JSON.stringify(from < to ? [from, to] : [to, from]);
      if (!bundles.has(pair)) bundles.set(pair, { size: 0, bends: 0 });
      const group = bundles.get(pair);
      group.size++;
      group.bends += bends - priorBends;
    }
    direct += Math.abs(points[0][0] - points.at(-1)[0]) + Math.abs(points[0][1] - points.at(-1)[1]);
  }
  // A request and its reply are harder to associate if one takes a
  // detour. Keep the pair legible even among many unrelated links.
  let parallelBends = 0, parallelEdges = 0;
  for (const bundle of bundles.values()) {
    if (bundle.size < 2) continue;
    parallelBends += bundle.bends;
    parallelEdges += bundle.size;
  }
  const stretch = length / Math.max(1, direct);
  const links = diagram[RELATIONSHIP_COLLECTIONS[diagram.diagram_type]] ?? [];
  const path = diagram.mainPath ?? [];
  const spine = path.length ? path.slice(1).map((to, i) => ({ from: path[i], to }))
    : links.filter(e => e.variant === 'emphasis' || e.role === 'main');
  const flow = architecture || !spine.length ? links : spine;
  let back = 0, upward = 0, turns = 0;
  for (const { from, to } of flow) {
    const a = centers.get(from), b = centers.get(to);
    if (!a || !b) continue;
    if (b[0] < a[0] - 2 || (Math.abs(b[0] - a[0]) <= 2 && b[1] < a[1])) back++;
    if (b[1] < a[1] - 2 || (Math.abs(b[1] - a[1]) <= 2 && b[0] < a[0])) upward++;
    if (Math.abs(b[0] - a[0]) > 2 && Math.abs(b[1] - a[1]) > 2) turns++;
  }
  // A service tier can fan out to either side. Choose a single reading
  // axis for the drawing, so a downward link to the left is still forward.
  const discontinuity = ((architecture ? Math.min(back, upward) : back) + 0.35 * turns) / Math.max(1, flow.length);
  const area = boxes.reduce((sum, box) => sum + box.width * box.height, 0);
  const imbalance = [w, h].reduce((sum, size, axis) => sum + Math.abs(boxes.reduce((s, box) =>
    s + (centers.get(box.id)[axis] / size - 0.5) * box.width * box.height, 0)) / Math.max(1, area), 0);
  const coverage = area / (w * h);
  const readability = readabilityMetrics(svg, diagram, boxes, w, h);
  const empty = Math.max(0, 1 - readability.minQuadrant / Math.max(0.01, coverage));
  const crossings = metrics.rawCrossings ?? metrics.properCrossings ?? 0;
  const minFont = metrics.minProjectedNodeTextPx ?? 0;
  const n = Math.max(1, edges.length);
  const areaPerNode = w * h / Math.max(1, boxes.length);
  const meanEdgeLength = length / n;
  // For architecture, measure what the reader has to trace. Coverage,
  // aspect and quadrant occupancy remain diagnostics. None of them should
  // reward a taller hub or moving a distant leaf into an empty corner.
  // Workflow also drops the coverage/empty terms so a wider rescue column
  // cannot outscore a compact multi-column swimlane purely on card area.
  const workflow = diagram.diagram_type === 'workflow';
  const score = architecture
    ? 24 * crossings + 12 * bends / n + meanEdgeLength / 12 + 10 * Math.max(0, stretch - 1)
      + 5 * parallelBends / Math.max(1, parallelEdges)
      + 32 * discontinuity + w / 100 + h / 20 + 4 * Math.max(0, 12 - minFont)
    : 34 * Math.abs(Math.log(aspect / Math.max(1.3, Math.min(1.9, aspect))))
    + 4 * Math.max(0, 12 - minFont) + 24 * crossings + 6 * bends / n
    + 10 * Math.max(0, stretch - 1) + length / (30 * n)
    + 40 * imbalance + (workflow ? 0 : 360 * Math.max(0, 0.3 - coverage) + 90 * empty ** 2)
    + 14 * discontinuity + 120 * (readability.startLag ?? 0) + 24 * (readability.handoffs ?? 0);
  return { ...readability, areaPerNode: round(areaPerNode), meanEdgeLength: round(meanEdgeLength), score: round(score), aspect: round(aspect), minFont: round(minFont), crossings, bends,
    stretch: round(stretch), length: round(length), coverage: round(coverage), imbalance: round(imbalance),
    discontinuity: round(discontinuity), columns: new Set([...centers.values()].map(p => Math.round(p[0]))).size };
}

// Recompute the window after each browser rejection. Pairwise "within
// two" comparisons would be non-transitive and could admit a chain of
// progressively worse drawings. A planar solution always has zero slack.
export function bestComposition(rows) {
  const minimum = Math.min(...rows.map(row => row.crossings));
  const ceiling = minimum + Math.min(2, Math.floor(minimum / 10));
  return rows.filter(row => row.crossings <= ceiling)
    .sort((a, b) => a.score - b.score || a.crossings - b.crossings)[0];
}

// The static checks cannot see font fallback or browser chrome. Probe the
// best remaining drawing first. The actual published artifact is checked
// independently by finalize, with its normal provenance and evidence.
async function browserRejection(html, env) {
  const { runBrowserCheck, ChromeVisualBrowser, findChrome } = await import('../../bin/visual-check.mjs');
  const scratch = createOwnedTempDirectory('archify-composition-');
  try {
    const artifactPath = path.join(scratch.path, 'candidate.html');
    fs.writeFileSync(artifactPath, html, { flag: 'wx' });
    const { receipt } = await runBrowserCheck({
      artifactPath, outDir: path.join(scratch.path, 'review'), resolveChrome: () => findChrome({ env }),
      browserFactory: chrome => new ChromeVisualBrowser(chrome, { env }),
    });
    if (!receipt.ok) return receipt.diagnostics?.[0]?.code ?? 'browser-check';
  } finally {
    await scratch.cleanup();
  }
}

// A primary planner also runs during the initial render. Its capabilities
// apply only to its own candidates, never to a subsequent reflow or rescue.
export async function automaticChoice({ diagram, template, sourceEvidence, primary }, plans, fallback, rescue) {
  const type = diagram.diagram_type;
  const nodes = diagram[NODE_COLLECTIONS[type]];
  const links = diagram[RELATIONSHIP_COLLECTIONS[type]] ?? [];
  const env = rendererEnv();
  if ((!primary && env.ARCHIFY_AUTOMATIC_REFLOW !== '1') || !usesAutomaticLayout(diagram, primary)
      || !usesAutomaticLayout({ ...diagram, layout: undefined }, primary) || env.ARCHIFY_EMBEDDED_WORKFLOW === '1'
      || (env.ARCHIFY_QUALITY_PROFILE || diagram.meta?.quality_profile) !== 'showcase'
      || (nodes.length < 2 && !rescue) || !plans.length) return fallback();
  if ((type !== 'tree' && nodes.length > 40) || links.length > 64) {
    if (!rescue) return fallback();
    plans = [];
  }
  const candidates = [];
  const passing = [];
  for (const [strategy, build] of plans) {
    const row = { strategy };
    candidates.push(row);
    try {
      const diagnostics = [];
      const result = withIsolatedDiagnosticRecording(build, { diagnostics, capture: true });
      if (!result?.svg || result.ok === false || diagnostics.length || result.receipt?.diagnostics?.some(d => d.severity === 'warning')) {
        row.rejected = diagnostics[0]?.code ?? result?.diagnostics?.[0]?.code ?? result?.receipt?.diagnostics?.[0]?.code ?? 'unavailable';
        continue;
      }
      const html = renderDiagramHtml({
        diagram, template, sourceEvidence, diagramType: type, meta: diagram.meta, cards: diagram.cards, svg: result.svg,
      });
      const checked = checkRenderOutputHtml(html);
      if (!checked.ok || checked.composition.issues.length) {
        row.rejected = checked.composition.issues[0]?.code ?? 'artifact';
        continue;
      }
      Object.assign(row, compositionCost(result.svg, diagram, checked.composition.metrics));
      const failure = readabilityFailure(row);
      if (failure || !Number.isFinite(row.score)) {
        row.rejected = failure ?? 'invalid-cost';
        continue;
      }
      passing.push({ row, result, html });
    } catch (error) {
      if (!error.archifyDiagnostics?.length) throw error;
      row.rejected = error.archifyDiagnostics[0].code;
    }
  }
  let winner;
  while (passing.length) {
    const best = bestComposition(passing.map(entry => entry.row));
    const [entry] = passing.splice(passing.findIndex(candidate => candidate.row === best), 1);
    if (env.ARCHIFY_MEASURE_GLYPHS === '1') {
      const rejection = await browserRejection(entry.html, env);
      if (rejection) {
        entry.row.rejected = rejection;
        continue;
      }
    }
    winner = entry;
    break;
  }
  const selected = winner?.result ?? (rescue ?? fallback)();
  if (!selected?.svg) return selected;
  let strategy = winner?.row.strategy;
  if (!winner) {
    const html = renderDiagramHtml({
      diagram, template, sourceEvidence, diagramType: type, meta: diagram.meta, cards: diagram.cards, svg: selected.svg,
    });
    const cost = compositionCost(selected.svg, diagram, checkRenderOutputHtml(html).composition.metrics);
    const failure = readabilityFailure(cost);
    if (failure) {
      const message = 'No automatic composition met the card, caption and reading-order requirements.';
      throwDiagnosticError(message, [{ code: failure, message, subject: { diagramType: type }, evidence: cost }]);
    }
    strategy = rescue ? 'ordered-rail-rescue' : cost.columns === 1 ? 'single-column-rescue' : 'legacy-rescue';
    candidates.push({ strategy, ...cost });
  }
  const encoded = encodeURIComponent(JSON.stringify({ strategy, candidates }));
  return { ...selected, svg: selected.svg.replace('<svg ', '<svg data-layout-choice="' + encoded + '" ') };
}
