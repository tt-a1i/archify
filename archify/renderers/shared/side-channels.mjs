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
  const points = [[sx, sy], [x, sy], [x, ty], [to.cx + (track.across ? -sign : sign) * to.width / 2, ty]];
  const [anchor, baseline] = track.labelAtEnd ? points.at(-1) : points[0];
  const lx = anchor + (track.labelAtEnd ? -sign : sign) * (width / 2 + 20);
  const label = { lx, ly: baseline + 3, x: lx - width / 2, y: baseline - height / 2, width, height, parts };
  return { fromSide: side, toSide: track.across ? (sign > 0 ? 'left' : 'right') : side, points, label };
}

// Two facing banks. Local traffic stays on the outside of its bank and
// inter-bank links share a central gutter with separate label rails.
export function pairedChannels(banks, edges, measure, ordered = false, sharedRail = false, tight = false) {
  const column = new Map(banks.flatMap((bank, i) => bank.map(n => [n.id, i])));
  const channels = new Map();
  const reserves = [0, 0];
  const cross = [];
  const width = Math.max(...banks.flat().map(n => n.width));
  const extents = banks.map((nodes, i) => {
    const order = new Map(nodes.map((node, index) => [node.id, index]));
    const local = [];
    for (const edge of edges) {
      if (!order.has(edge.from)) continue;
      const track = { ...measure(edge), edge, sign: i ? 1 : -1 };
      channels.set(edge, track);
      if (column.get(edge.to) !== i) {
        track.sign *= -1;
        track.across = true;
        cross.push(track);
        // Both directions can share one label rail. Reserve the mask
        // on the arrival port when travelling towards that bank.
        const rail = sharedRail === 'right' ? 1 : sharedRail ? 0 : i;
        track.labelAtEnd = rail !== i;
        reserves[rail] = Math.max(reserves[rail], track.width + (sharedRail ? 32 : 40));
        if (sharedRail) reserves[1 - rail] = 24;
      } else {
        track.lo = Math.min(order.get(edge.from), order.get(edge.to));
        track.hi = Math.max(order.get(edge.from), order.get(edge.to));
        local.push(track);
      }
    }
    const rail = Math.max(0, ...local.map(t => t.width)) + (sharedRail ? 32 : 36);
    local.sort((a, b) => a.hi - a.lo - (b.hi - b.lo));
    local.forEach((track, index) => {
      track.distance = Math.max(rail, ...local.slice(0, index).filter(p =>
        p.hi >= track.lo && p.lo <= track.hi).map(p => p.distance + 12));
    });
    return 12 + Math.max(0, ...local.map(t => t.distance));
  });
  // A descending link leaves the left bank early and bends near
  // the right bank. Ascending links do the reverse.
  const ranks = new Map(banks.flatMap(bank => bank.map((n, i) => [n.id, i])));
  const slope = t => t.sign * (ranks.get(t.edge.to) - ranks.get(t.edge.from));
  cross.sort((a, b) => slope(a) - slope(b));
  const gap = reserves[0] + reserves[1] + 12 * (cross.length + 1);
  cross.forEach((track, index) => {
    const x = reserves[0] + (index + 1) * 12;
    track.distance = track.sign > 0 ? x : gap - x;
  });
  for (const node of banks.flat()) {
    for (const across of [true, false]) {
      const ports = [...channels.values()].filter(t => Boolean(t.across) === across &&
        (t.edge.from === node.id || t.edge.to === node.id));
      const peer = t => ranks.get(t.edge.from === node.id ? t.edge.to : t.edge.from);
      const offset = t => peer(t) - ranks.get(node.id);
      ports.sort((a, b) => across ? peer(a) - peer(b)
        : Math.sign(offset(a)) - Math.sign(offset(b)) || offset(b) - offset(a)
          || Math.sign(offset(a)) * (b.distance - a.distance));
      const pitch = t => (t.labelAtEnd ? t.edge.to : t.edge.from) === node.id ? t.height + (tight ? 10 : 16) : tight ? 18 : 24;
      const total = ports.reduce((sum, t) => sum + pitch(t), 0);
      node.height = Math.max(node.height, total + 16);
      let y = -total / 2;
      for (const port of ports) {
        port[port.edge.from === node.id ? 'start' : 'end'] = y + pitch(port) / 2;
        y += pitch(port);
      }
    }
  }
  if (ordered) orderTracks(cross, gap, (id, dy) => ranks.get(id) + Math.atan(dy / 64) / Math.PI);
  return { channels, extents, gap, cardWidth: width };
}

// A horizontal leg crosses another link's vertical track iff its port
// height falls inside that track's open interval. With two banks the
// pair cost depends only on which track is leftmost. Sort using the
// actual port offsets, then remove avoidable double intersections.
function orderTracks(tracks, gap, height) {
  const left = t => t.sign > 0 ? t.distance : gap - t.distance;
  tracks.sort((a, b) => left(a) - left(b));
  const slots = tracks.map(left);
  const spans = new Map(tracks.map(t => {
    const a = height(t.edge.from, t.start);
    const b = height(t.edge.to, t.end);
    return [t, t.sign > 0 ? [a, b] : [b, a]];
  }));
  const inside = (y, [a, b]) => (y - a) * (y - b) < 0;
  const cost = (a, b) => Number(inside(spans.get(b)[0], spans.get(a)))
    + Number(inside(spans.get(a)[1], spans.get(b)));
  for (let i = 1; i < tracks.length; i++) {
    const current = tracks[i];
    let delta = 0, best = 0, at = i;
    for (let j = i - 1; j >= 0; j--) {
      delta += cost(current, tracks[j]) - cost(tracks[j], current);
      if (delta < best) { best = delta; at = j; }
    }
    tracks.splice(i, 1);
    tracks.splice(at, 0, current);
  }
  tracks.forEach((t, i) => { t.distance = t.sign > 0 ? slots[i] : gap - slots[i]; });
}

// Repeat with the actual baselines. Tall cards, uneven rows and frames
// can invert the estimated slope between different banks.
export function refineTracks(channels, gap, centerY) {
  const across = [...channels.values()].filter(track => track.across);
  orderTracks(across, gap, (id, dy) => centerY(id) + dy);
}
