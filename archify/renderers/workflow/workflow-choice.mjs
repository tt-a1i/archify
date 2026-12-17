import { bestComposition, compositionCost } from '../shared/composition-choice.mjs';
import { layoutReportFromSvg } from '../shared/layout-report.mjs';
import { withIsolatedDiagnosticRecording } from '../shared/diagnostics.mjs';
import { checkRenderOutputHtml } from '../../scripts/check-render-output.mjs';
import { renderDiagramHtml } from '../shared/cli.mjs';
import { measureSemanticCard, WORKFLOW_CARD_WIDTH } from './workflow-layout.mjs';
import { withinTitleRoutingBudget } from './workflow-return-fan.mjs';

// Use the final mask and actual line spans, including after station changes.
// Short complete labels need no extra line capacity. A continuation needs
// room for at least eight full-width glyphs (or fourteen Latin advances).
function captionMetrics(svg) {
  let labels = 0, strips = 0, maxLines = 0, minRatio = Infinity;
  for (const match of svg.matchAll(/<rect\b([^>]*\bc-pill\b[^>]*)>\s*<text\b([^>]*)>([\s\S]*?)<\/text>/g)) {
    const width = Number(match[1].match(/\bwidth="([^"]+)"/)?.[1]);
    const height = Number(match[1].match(/\bheight="([^"]+)"/)?.[1]);
    const font = Number(match[2].match(/font-size="([^"]+)"/)?.[1]);
    const lines = match[3].match(/<tspan\b/g)?.length || 1;
    labels++;
    if (width < height * 2 || lines > 4 || (lines > 1 && width < 9 * font + 8)) strips++;
    minRatio = Math.min(minRatio, width / height);
    maxLines = Math.max(maxLines, lines);
  }
  return { labels, strips, maxLines, minRatio: labels ? minRatio : null };
}

function orderMetrics(svg, diagram, { nodes: boxes, edges }) {
  const byId = new Map(boxes.map(b => [b.id, b]));
  const frames = [...svg.matchAll(/<rect\b[^>]*data-composition-frame-kind="lane"[^>]*>/g)]
    .map(([tag]) => ['x', 'y', 'width', 'height'].map(k => Number(tag.match(new RegExp(' ' + k + '="([^"]+)"'))?.[1])));
  const columns = frames.some(f => f[0] !== frames[0][0]);
  const extent = (b, axis) => axis ? b.y + b.height : b.x + b.width;
  const start = (b, axis) => axis ? b.y : b.x;
  const earlier = (a, b, axis) => extent(a, axis) <= start(b, axis);
  // Ranked workflows can advance horizontally across lanes. Wrapped
  // bands advance vertically. Choose one consistent axis for the whole
  // path, never a different axis to excuse each individual reversal.
  const path = (diagram.mainPath ?? []).map(id => byId.get(id)).filter(Boolean);
  const backwards = (a, b, vertical) => earlier(b, a, vertical)
    || (!earlier(a, b, vertical) && earlier(b, a, !vertical));
  const count = vertical => path.slice(1).filter((b, i) => backwards(path[i], b, vertical)).length;
  // The workflow contract allows a same-rank handoff across actors.
  // Only a genuinely left-to-right sequence can use that convention.
  // A one-column stack must still read strictly from top to bottom.
  const cx = b => b.x + b.width / 2;
  const owners = new Map((diagram.nodes ?? []).map(n => [n.id, n.lane]));
  // Straight vertical handoffs come back up a column without a detour.
  const handoffs = path.slice(1).filter((b, i) => cx(b) === cx(path[i])
    && owners.get(b.id) !== owners.get(path[i].id) && earlier(b, path[i], true)
    && !edges.some(edge => edge.from === path[i].id && edge.to === b.id && edge.points.length === 2)).length;
  const ranked = path.length > 1 && cx(path.at(-1)) > cx(path[0])
    && path.slice(1).every((b, i) => cx(b) >= cx(path[i]));
  // A wider card in a different lane may extend back into the previous
  // card's x range even though its rank center advances.
  const horizontalBack = ranked ? path.slice(1).filter((b, i) =>
    cx(b) === cx(path[i]) && owners.get(b.id) === owners.get(path[i].id) && earlier(b, path[i], true)).length
    : count(false);
  const vertical = !columns && count(true) <= horizontalBack;
  const reversals = vertical ? count(true) : horizontalBack;
  const incoming = new Set((diagram.edges ?? []).filter(e => e.role !== 'return').map(e => e.to));
  const root = diagram.nodes?.find(n => !incoming.has(n.id));
  const entry = path[0] ?? byId.get(root?.id ?? diagram.nodes?.[0]?.id);
  const startLag = entry ? boxes.filter(b => backwards(entry, b, vertical)).length / boxes.length : 0;
  const frameAxis = columns ? 0 : 1;
  let laneErrors = frames.slice(1).filter((frame, i) => frame[frameAxis] <= frames[i][frameAxis]).length;
  for (const node of diagram.nodes ?? []) {
    const box = byId.get(node.id);
    const frame = frames[diagram.lanes?.findIndex(l => l.id === node.lane)];
    if (!box || !frame) continue;
    const [x, y, w, h] = frame;
    if (box.x < x || box.x + box.width > x + w || box.y < y || box.y + box.height > y + h) laneErrors++;
  }
  return { reversals, startLag, laneErrors, handoffs };
}

function measureWorkflow(svg, workflow, metrics) {
  const layout = layoutReportFromSvg(svg, 'workflow');
  const order = orderMetrics(svg, workflow, layout);
  const spine = workflow.mainPath?.length ? workflow.mainPath.slice(1).map((to, i) => ({ from: workflow.mainPath[i], to }))
    : workflow.edges.filter(e => e.variant === 'emphasis' || e.role === 'main');
  return { ...order, ...captionMetrics(svg),
    narrowCards: layout.nodes.filter(node => node.width < 92).length,
    ...compositionCost(svg, workflow, metrics, { layout, ...order, flow: spine.length ? spine : workflow.edges }) };
}

// A straight link can still lead the reader a long way back down a lane.
// Compare logical ranks even without a mainPath, excluding real returns.
// Charge only for space and travel another checked layout could save.
function scoreWorkflowAlternatives(passing, workflow) {
  if (passing.length < 2) return;
  const useful = new Map(workflow.nodes.map(node => [node.id, measureSemanticCard(node, { singleLine: 'all' }).width]));
  const shortest = Math.min(...passing.map(({ row }) => row.length));
  const lowest = Math.min(...passing.map(({ result }) => result.receipt.viewBox[1]));
  for (const { row, result } of passing) {
    const { nodes, viewBox } = result.receipt;
    const byId = new Map(nodes.map(node => [node.id, node]));
    let backward = 0;
    for (const { from, to, role } of workflow.edges) {
      const a = byId.get(from), b = byId.get(to);
      if (role === 'return' || a.col >= b.col) continue;
      // A folded row can continue back along the same lane. A handoff
      // across lanes pays for the whole trip back to an earlier column.
      const allowance = a.lane === b.lane ? useful.get(to) : 0;
      backward += Math.max(0, a.x - (b.x + b.width) - allowance);
    }
    // Normalizing short labels to a common card is useful space. Count
    // the cost of irregular rows as well as avoidable title breaks.
    const excess = nodes.reduce((sum, node) => sum + Math.max(0, node.width / Math.max(WORKFLOW_CARD_WIDTH, useful.get(node.id)) - 1), 0);
    const widths = new Set(nodes.map(node => node.width));
    const rowCenter = node => node.y + node.height / 2;
    const irregular = Math.max(0, widths.size - 2)
      + new Set(nodes.map(node => [rowCenter(node), node.height].join(':'))).size - new Set(nodes.map(rowCenter)).size;
    const extraTravel = (row.length - shortest) / Math.max(1, workflow.edges.length);
    // Balanced margins sometimes allow an unbroken title that the first
    // ranked plan could not fit. Charge only for avoidable breaks.
    let avoidableSplits = 0;
    for (const other of passing) {
      if (other.row.crossings === row.crossings && withinTitleRoutingBudget(other.row, row)) {
        avoidableSplits = Math.max(avoidableSplits, result.splitTitles - other.result.splitTitles);
      }
    }
    // Price a long reversal or excess height by distance. Normalize
    // card waste and route length so larger diagrams stay comparable.
    const penalty = backward / 32 + 8 * excess / nodes.length + (viewBox[1] - lowest) / 32
      + extraTravel / 24 + 2 * (avoidableSplits + irregular);
    row.score = Math.round((row.score + penalty) * 100) / 100;
  }
}

function readabilityFailure(metrics) {
  if (metrics.narrowCards) return 'composition/narrow-card';
  if (metrics.strips) return 'composition/edge-label-shape';
  if (metrics.reversals) return 'composition/reading-order';
  if (metrics.laneErrors) return 'composition/frame-order';
}

// Only compete checked drawings. Keep the constructive rail independent of
// all search budgets, and keep the native diagnostics if no rescue works.
export function chooseWorkflow(artifact, plans, fallback, rescue) {
  const candidates = [];
  const passing = [];
  function consider([strategy, build]) {
    const row = { strategy };
    candidates.push(row);
    const result = withIsolatedDiagnosticRecording(build);
    if (!result.ok || result.receipt.diagnostics.length) {
      row.rejected = result.receipt.diagnostics[0]?.code ?? 'unavailable';
      return;
    }
    const checked = checkRenderOutputHtml(renderDiagramHtml({ ...artifact, svg: result.svg }));
    if (!checked.ok || checked.composition.issues.length) {
      row.rejected = checked.composition.issues[0]?.code ?? 'artifact';
      return;
    }
    Object.assign(row, measureWorkflow(result.svg, artifact.diagram, checked.composition.metrics));
    const failure = readabilityFailure(row);
    if (failure || !Number.isFinite(row.score)) row.rejected = failure ?? 'invalid-cost';
    else passing.push({ row, result });
  }
  for (const plan of plans) consider(plan);
  if (!passing.length && rescue) consider(['ordered-rail-rescue', rescue]);
  if (!passing.length) return fallback();
  scoreWorkflowAlternatives(passing, artifact.diagram);
  const winner = bestComposition(passing.map(entry => entry.row));
  const { result } = passing.find(entry => entry.row === winner);
  const { mode, rung } = result.receipt;
  const choice = { strategy: winner.strategy, candidates, ...(mode && { mode, rung }) };
  const encoded = encodeURIComponent(JSON.stringify(choice));
  return { ...result, receipt: { ...result.receipt, ...choice },
    svg: result.svg.replace('<svg ', '<svg data-layout-choice="' + encoded + '" ') };
}
