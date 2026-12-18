// A pair of transitions in opposite endpoint order must cross somewhere in
// the strip between rows. Extend one through a free gap and let it approach
// the lower row from below. Its return must nest with all existing loops.
function interleaves(a, b) {
  return (a.lo < b.lo && b.lo < a.hi && a.hi < b.hi)
    || (b.lo < a.lo && a.lo < b.hi && b.hi < a.hi);
}

const interval = (a, b) => ({ lo: Math.min(a, b), hi: Math.max(a, b) });

export function planUnderpasses(connectors, lowerRow, rowIndex, states, budget, margin) {
  const cx = id => states.get(id).cx;
  const edges = connectors.filter(c => c.kind === 'single' && c.gap === rowIndex - 1);
  const fixed = connectors.filter(c => c.kind === 'loop' && c.gap === rowIndex)
    .map(c => interval(cx(c.transition.from), cx(c.transition.to)));
  // A drop to the next row has to pass through this same strip. Shared
  // exits originate on the spine only, so these drops are all singles.
  const drops = connectors.filter(c => c.kind === 'single' && c.gap === rowIndex).map(c => cx(c.upperId));
  const inverted = (a, ax, b, bx) => (cx(a.upperId) - cx(b.upperId)) * (ax - bx) < 0;
  const conflicts = [];
  for (const [i, a] of edges.entries()) {
    for (const b of edges.slice(i + 1)) {
      if (inverted(a, cx(a.lowerId), b, cx(b.lowerId))) conflicts.push([a, b]);
    }
  }
  if (!conflicts.length) return;

  const row = [...lowerRow].sort((a, b) => a.x - b.x);
  const lanes = [];
  for (let i = 0; i <= row.length; i++) {
    const low = i ? row[i - 1].x + row[i - 1].width + 10 : margin / 2;
    const high = i < row.length ? row[i].x - 10 : budget - margin / 2;
    if (low <= high) lanes.push({ low, high });
  }

  let best;
  function assign(moved, plan = [], cost = 0) {
    if (plan.length === moved.length) {
      if (!best || cost < best.cost) best = { cost, plan };
      return;
    }
    const edge = moved[plan.length];
    const from = cx(edge.upperId);
    const to = cx(edge.lowerId);
    for (const lane of lanes) {
      const x = Math.max(lane.low, Math.min(lane.high, from));
      const span = interval(x, to);
      if (drops.some(x => span.lo < x && x < span.hi) || fixed.some(loop => interleaves(loop, span))
          || plan.some(item => item.lane === lane || interleaves(item.span, span) || inverted(edge, x, item.edge, item.x))
          || edges.some(other => !moved.includes(other) && inverted(edge, x, other, cx(other.lowerId)))) continue;
      const extra = Math.abs(x - from) + Math.abs(x - to) - Math.abs(from - to);
      assign(moved, [...plan, { edge, lane, x, span }], cost + 100 + extra + Math.abs(x - from) / 4);
    }
  }

  // Only an endpoint of the first remaining inversion can resolve it.
  // Two moves bound the search at four subsets, even on a dense graph.
  function cover(moved) {
    const first = conflicts.find(pair => pair.every(edge => !moved.includes(edge)));
    if (!first) assign(moved);
    else if (moved.length < 2) for (const edge of first) cover([...moved, edge]);
  }
  cover([]);
  for (const { edge, lane, x } of best?.plan || []) edge.underpass = { ...lane, x };
}
