// Both the showcase chooser and a standalone fold must check the final
// card positions. Logical ranks alone cannot detect a reversed folded run.
export function orderMetrics(svg, diagram, { nodes: boxes, edges }) {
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

export function workflowOrderFailure(metrics) {
  if (metrics.reversals) return 'composition/reading-order';
  if (metrics.laneErrors) return 'composition/frame-order';
}
