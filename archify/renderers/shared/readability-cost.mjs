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

function leastOccupied(boxes, w, h) {
  const quadrants = [0, 0, 0, 0];
  for (const { x, y, width, height } of boxes) {
    const left = Math.max(0, Math.min(width, w / 2 - x));
    const top = Math.max(0, Math.min(height, h / 2 - y));
    quadrants[0] += left * top;
    quadrants[1] += (width - left) * top;
    quadrants[2] += left * (height - top);
    quadrants[3] += (width - left) * (height - top);
  }
  return Math.min(...quadrants) * 4 / (w * h);
}

function orderMetrics(svg, diagram, boxes) {
  const byId = new Map(boxes.map(b => [b.id, b]));
  const stages = diagram.diagram_type === 'dataflow';
  const frames = [...svg.matchAll(/<rect\b[^>]*data-composition-frame-kind="(lane|stage)"[^>]*>/g)]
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
  const handoffs = path.slice(1).filter((b, i) => cx(b) === cx(path[i])
    && owners.get(b.id) !== owners.get(path[i].id) && earlier(b, path[i], true)).length;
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
    const frame = frames[stages ? node.stage : diagram.lanes?.findIndex(l => l.id === node.lane)];
    if (!box || !frame) continue;
    const [x, y, w, h] = frame;
    if (box.x < x || box.x + box.width > x + w || box.y < y || box.y + box.height > y + h) laneErrors++;
  }
  return stages ? { stageErrors: laneErrors } : { reversals, startLag, laneErrors, handoffs };
}

export function readabilityMetrics(svg, diagram, boxes, w, h) {
  const order = ['workflow', 'dataflow'].includes(diagram.diagram_type) ? orderMetrics(svg, diagram, boxes) : {};
  const floor = { workflow: 92, architecture: 120, tree: 140, dataflow: 112 }[diagram.diagram_type];
  const narrowCards = boxes.filter(b => b.width < floor).length;
  return { ...captionMetrics(svg), ...order, narrowCards, minQuadrant: leastOccupied(boxes, w, h),
    minCard: boxes.length ? Math.min(...boxes.map(b => b.width)) : null };
}

export function readabilityFailure(metrics) {
  if (metrics.narrowCards) return 'composition/narrow-card';
  if (metrics.strips) return 'composition/edge-label-shape';
  if (metrics.reversals) return 'composition/reading-order';
  if (metrics.laneErrors || metrics.stageErrors) return 'composition/frame-order';
}
