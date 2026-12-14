// A vertically ordered stack of equal-width cards can use both sides for
// routes. Each edge gets a horizontal label station and two distinct ports.
export function sideChannels(nodes, edges, measure) {
  const order = new Map(nodes.map((node, i) => [node.id, i]));
  const tracks = edges.map(edge => {
    const a = order.get(edge.from), b = order.get(edge.to);
    return { edge, a, b, lo: Math.min(a, b), hi: Math.max(a, b), ...measure(edge) };
  });
  const sides = [[], []];
  // Interleaved intervals must cross on the same face. Put the longest
  // intervals first, then nest shorter spans inside them.
  function conflicts(side, track) {
    return side.filter(peer => peer.lo < track.lo && track.lo < peer.hi && peer.hi < track.hi
      || track.lo < peer.lo && peer.lo < track.hi && track.hi < peer.hi).length;
  }
  tracks.sort((a, b) => (b.hi - b.lo) - (a.hi - a.lo));
  for (const track of tracks) {
    const cost = side => conflicts(side, track) * (tracks.length + 1) + side.length;
    sides[Number(cost(sides[1]) < cost(sides[0]))].push(track);
  }
  // Move a track across the spine only for a strict crossing reduction.
  for (let sweep = 0; sweep < 4; sweep++) {
    let changed = false;
    for (const track of tracks) {
      const i = Number(sides[1].includes(track));
      if (conflicts(sides[i], track) <= conflicts(sides[1 - i], track)) continue;
      sides[i].splice(sides[i].indexOf(track), 1);
      sides[1 - i].push(track);
      changed = true;
    }
    if (!changed) break;
  }
  const cardWidth = Math.max(...nodes.map(node => node.width));
  const extents = sides.map((side, index) => {
    const reserve = Math.max(0, ...side.map(t => t.width)) + 46;
    const sorted = side.sort((a, b) => (a.hi - a.lo) - (b.hi - b.lo));
    for (const [i, track] of sorted.entries()) {
      track.sign = index ? 1 : -1;
      track.distance = Math.max(reserve, ...sorted.slice(0, i)
        .filter(peer => peer.hi >= track.lo && track.hi >= peer.lo).map(peer => peer.distance + 16));
    }
    return Math.max(0, ...side.map(t => t.distance)) + 26;
  });
  for (const [i, node] of nodes.entries()) {
    for (const side of sides) {
      const ports = side.filter(t => t.a === i || t.b === i);
      const offset = t => (t.a === i ? t.b : t.a) - i;
      // Farther destinations take the outside port on each half.
      ports.sort((a, b) => Math.sign(offset(a)) - Math.sign(offset(b)) || offset(b) - offset(a)
        || Math.sign(offset(a)) * (b.distance - a.distance));
      const pitch = t => t.a === i ? t.height + 16 : 24;
      const total = ports.reduce((n, t) => n + pitch(t), 0);
      node.height = Math.max(node.height, total + 16);
      let y = -total / 2;
      for (const port of ports) {
        port[port.a === i ? 'start' : 'end'] = y + pitch(port) / 2;
        y += pitch(port);
      }
    }
  }
  return { cardWidth, extents, channels: new Map(tracks.map(t => [t.edge, t])) };
}

export function channelRoute(track, from, to) {
  const { sign, start, end, width, height, parts } = track;
  const x = from.cx + sign * (from.width / 2 + track.distance);
  const side = sign > 0 ? 'right' : 'left';
  const sx = from.cx + sign * from.width / 2, sy = from.cy + start, ty = to.cy + end;
  const points = [[sx, sy], [x, sy], [x, ty], [to.cx + sign * to.width / 2, ty]];
  const lx = sx + sign * (width / 2 + 20);
  const label = { lx, ly: sy + 3, x: lx - width / 2, y: sy - height / 2, width, height, parts };
  return { fromSide: side, toSide: side, points, label };
}
