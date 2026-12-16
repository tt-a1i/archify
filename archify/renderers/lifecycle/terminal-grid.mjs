// A terminal fan has no outgoing edges to thread through its columns. Give
// each deeper row its own vertical lane, outermost lane to deepest state.
export function terminalGrid(row, transitions, budget, gap, height) {
  const incoming = new Map();
  const sources = new Set();
  for (const edge of transitions) {
    sources.add(edge.from);
    incoming.set(edge.to, incoming.has(edge.to) ? null : edge.from);
  }
  const fans = new Map();
  for (const state of row) {
    const source = incoming.get(state.id);
    if (!source || sources.has(state.id)) continue;
    if (!fans.has(source)) fans.set(source, []);
    fans.get(source).push(state);
  }
  const members = [...fans.values()].sort((a, b) => b.length - a.length)[0];
  if (!members || members.length < 3) return;
  const otherWidth = row.reduce((sum, state) => sum + (members.includes(state) ? 0 : state.width + gap), 0);
  const lane = 20;
  const maxColumns = Math.floor((budget - otherWidth + lane) / (Math.min(...members.map(state => state.width)) + lane));
  let best;
  for (const direction of ['RIGHT', 'DOWN']) {
    for (let columns = 1; columns <= Math.min(Math.ceil(members.length / 2), maxColumns); columns++) {
      const rows = Math.ceil(members.length / columns);
      const slots = members.map((state, i) => ({
        state,
        col: direction === 'RIGHT' ? i % columns : Math.floor(i / rows),
        row: direction === 'RIGHT' ? Math.floor(i / columns) : i % rows,
      }));
      const reserve = (rows - 1) * lane;
      let width = 0;
      for (let col = 0; col < columns; col++) {
        const stack = slots.filter(slot => slot.col === col);
        if (!stack.length) break;
        for (const slot of stack) {
          slot.x = width + reserve;
          slot.y = slot.row * (height + lane);
          slot.inset = slot.row * lane;
        }
        width += reserve + Math.max(...stack.map(slot => slot.state.width)) + lane;
      }
      width -= lane;
      if (width + otherWidth > budget) continue;
      const gridHeight = rows * (height + lane) - lane;
      // Balance the terminal block against the horizontal path. A single
      // column always flows down even when both enumerations coincide.
      const score = Math.max(width + otherWidth, gridHeight * 3);
      if (!best || score < best.score || (score === best.score && width < best.width)) {
        best = { slots, width, height: gridHeight, direction: columns === 1 ? 'DOWN' : direction, score };
      }
    }
  }
  return best;
}
