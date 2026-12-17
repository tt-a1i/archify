// Pair successive states, alternating left-to-right and right-to-left.
// Each row owns a strip on either side for terminal states. Grow that
// row before allocating the turn to the next pair.
export function serpentine(states, path, transitions, captions) {
  const spine = new Map(path.map((id, i) => [id, i]));
  const branches = new Map(path.map(id => [id, []]));
  const children = new Set(), steps = new Map(), loops = new Map();
  for (const edge of transitions) {
    const a = spine.get(edge.from), b = spine.get(edge.to);
    if (a === undefined) return;
    if (b === undefined) {
      if (children.has(edge.to)) return;
      children.add(edge.to);
      branches.get(edge.from).push(edge);
    } else if (a === b && !loops.has(a) && a % 2 === 1) {
      loops.set(a, edge);
    } else if (Math.abs(a - b) === 1) {
      const i = Math.min(a, b);
      if (!steps.has(i)) steps.set(i, []);
      steps.get(i).push(edge);
    } else return;
  }
  if (children.size + path.length !== states.size) return;
  const side = i => [0, 1, 1, 0][i % 4];
  const max = list => Math.max(0, ...list);
  const mainWidth = max(path.map(id => states.get(id).width));
  const exits = [0, 1].map(s => path.filter((_, i) => side(i) === s).flatMap(id => branches.get(id)));
  const station = edges => max(edges.map(e => captions.get(e).width)) + 56;
  const wings = exits.map(edges => edges.length ? max(edges.map(e => states.get(e.to).width)) + station(edges) : 0);
  const gap = station([...steps].filter(([i]) => !(i % 2)).flatMap(([, edges]) => edges));
  const left = wings[0] + 52, right = left + mainWidth + gap;
  const routes = new Map(), placedLabels = new Map();
  function place(state, x, cy) {
    Object.assign(state, { x, y: cy - state.height / 2, cx: x + state.width / 2, cy });
  }
  function route(edge, points, segment = 0) {
    routes.set(edge, { points, segment, labelMode: 'on' });
    if (!edge.label && !edge.note) return;
    const { width, height } = captions.get(edge);
    const [a, b] = points.slice(segment, segment + 2);
    const cx = (a[0] + b[0]) / 2, cy = (a[1] + b[1]) / 2;
    placedLabels.set(edge, { x: cx - width / 2, y: cy - height / 2, width, height, cx, cy, onRoute: true });
  }
  let y = 32;
  for (let i = 0; i < path.length; i += 2) {
    const pair = path.slice(i, i + 2).map(id => states.get(id));
    const links = steps.get(i) ?? [];
    const pitch = Math.max(40, max(links.map(e => captions.get(e).height)) + 16);
    const loop = loops.get(i + 1);
    if (loop) y += captions.get(loop).height + 52;
    const rows = pair.map(parent => {
      const leaves = branches.get(parent.id);
      const heights = leaves.map(e => Math.max(states.get(e.to).height, captions.get(e).height) + 24);
      return { leaves, heights, total: heights.reduce((a, b) => a + b, 0) };
    });
    if (rows.some(r => Math.floor(r.leaves.length / 2) * 18 > mainWidth / 2 - 10)) return;
    const height = Math.max(...pair.map(s => s.height), links.length * pitch, ...rows.map(r => r.total + 32));
    const cy = y + height / 2;
    pair.forEach((state, k) => {
      const s = side(i + k), sign = s ? 1 : -1;
      state.width = mainWidth;
      place(state, s ? right : left, cy);
      const { leaves, heights, total } = rows[k];
      let cursor = cy - total / 2;
      leaves.forEach((edge, j) => {
        const leaf = states.get(edge.to);
        let port = cursor + heights[j] / 2;
        if (state.id === path[0] && Math.abs(port - cy) < 18) port += 24;
        const start = state.cx + sign * mainWidth / 2;
        const end = start + sign * station(exits[s]);
        place(leaf, s ? end : end - leaf.width, port);
        if (Math.abs(port - cy) <= state.height / 2 - 8) {
          route(edge, [[start, port], [end, port]]);
        } else {
          // The outermost leaf uses the innermost port. Keep the
          // middle of the face free for the turn to the next pair.
          const lane = Math.max(1, Math.floor(leaves.length / 2) - Math.min(j, leaves.length - 1 - j));
          const x = start - sign * 18 * lane;
          route(edge, [[x, cy + Math.sign(port - cy) * state.height / 2], [x, port], [end, port]], 1);
        }
        cursor += heights[j];
      });
    });
    if (loop) {
      const state = pair[1], top = y - captions.get(loop).height / 2 - 32;
      route(loop, [[state.x + 18, state.y], [state.x + 18, top],
        [state.x + mainWidth - 18, top], [state.x + mainWidth - 18, state.y]], 1);
    }
    if ((links.length - 1) * pitch + 16 > Math.min(...pair.map(s => s.height))) return;
    links.forEach((edge, j) => {
      const port = cy + (j - (links.length - 1) / 2) * pitch;
      const points = [[left + mainWidth, port], [right, port]];
      route(edge, states.get(edge.from).x === left ? points : points.reverse());
    });
    if (i) {
      const turn = steps.get(i - 1);
      if (turn.length !== 1) return;
      const prev = states.get(path[i - 1]);
      route(turn[0], [[prev.cx, prev.y + prev.height], [prev.cx, pair[0].y]]);
    }
    y += height + (i + 2 < path.length ? max(steps.get(i + 1).map(e => captions.get(e).height)) + 68 : 0);
  }
  return { routes, placedLabels, contentRight: right + mainWidth + wings[1], contentBottom: y,
    frames: [], junctions: [], unplacedLabels: [], degradationRung: 3 };
}
