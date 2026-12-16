import { layoutReportFromSvg } from './layout-report.mjs';

const round = n => Math.round(n * 100) / 100;

// Measure the final routed drawing, not the initial placement. Length is
// normalized by diagram size for scoring but reported in SVG coordinates.
export function compositionCost(svg, diagram, metrics, readability = {}) {
  const { nodes, edges, viewBox: [w, h] } = readability.layout ?? layoutReportFromSvg(svg, diagram.diagram_type);
  const aspect = w / h;
  const boxes = nodes.filter(n => Number.isFinite(n.x));
  const centers = new Map(boxes.map(n => [n.id, [n.x + n.width / 2, n.y + n.height / 2]]));
  let length = 0, bends = 0, direct = 0;
  for (const { points } of edges) {
    let last;
    for (let i = 1; i < points.length; i++) {
      const x = points[i][0] - points[i - 1][0], y = points[i][1] - points[i - 1][1];
      if (!x && !y) continue;
      length += Math.hypot(x, y);
      if (last && last[0] * y !== last[1] * x) bends++;
      last = [x, y];
    }
    direct += Math.abs(points[0][0] - points.at(-1)[0]) + Math.abs(points[0][1] - points.at(-1)[1]);
  }
  const stretch = length / Math.max(1, direct);
  const flow = readability.flow ?? diagram.edges ?? [];
  let back = 0, turns = 0;
  for (const { from, to } of flow) {
    const a = centers.get(from), b = centers.get(to);
    if (!a || !b) continue;
    if (b[0] < a[0] - 2 || (Math.abs(b[0] - a[0]) <= 2 && b[1] < a[1])) back++;
    if (Math.abs(b[0] - a[0]) > 2 && Math.abs(b[1] - a[1]) > 2) turns++;
  }
  const discontinuity = (back + 0.35 * turns) / Math.max(1, flow.length);
  const area = boxes.reduce((sum, box) => sum + box.width * box.height, 0);
  const imbalance = [w, h].reduce((sum, size, axis) => sum + Math.abs(boxes.reduce((s, box) =>
    s + (centers.get(box.id)[axis] / size - 0.5) * box.width * box.height, 0)) / Math.max(1, area), 0);
  const crossings = metrics.rawCrossings ?? metrics.properCrossings ?? 0;
  const minFont = metrics.minProjectedNodeTextPx ?? 0;
  const n = Math.max(1, edges.length);
  // Occupied area is not a reward. Compare the actual routes a reader
  // follows, their ordering and the projected size of the text.
  const score = 34 * Math.abs(Math.log(aspect / Math.max(1.3, Math.min(1.9, aspect))))
    + 4 * Math.max(0, 12 - minFont) + 24 * crossings + 6 * bends / n
    + 10 * Math.max(0, stretch - 1) + length / (30 * n)
    + 40 * imbalance
    + 14 * discontinuity + 120 * (readability.startLag ?? 0) + 24 * (readability.handoffs ?? 0);
  return { score: round(score), crossings, bends, length: round(length), stretch: round(stretch) };
}

export function bestComposition(rows) {
  return rows.reduce((best, row) => !best || row.crossings < best.crossings
    || (row.crossings === best.crossings && row.score < best.score) ? row : best, null);
}
