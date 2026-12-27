import { sideChannels, channelRoute } from './side-channels.mjs';

// Insert secondary nodes without changing the primary reading order.
// Prefer positions that keep mutually interleaved spans on opposite pages.
function orderStack(spine, nodes, edges) {
  const order = [...spine];
  const neighbours = id => edges.flatMap(e => e.from === id ? [e.to] : e.to === id ? [e.from] : []);
  const pending = nodes.map(n => n.id).filter(id => !order.includes(id));
  pending.sort((a, b) => neighbours(b).length - neighbours(a).length);
  for (const id of pending) {
    let best = Infinity, place = order.length;
    for (let i = 0; i <= order.length; i++) {
      const ids = [...order];
      ids.splice(i, 0, id);
      const spans = edges.map(e => [ids.indexOf(e.from), ids.indexOf(e.to)].sort((a, b) => a - b))
        .filter(([a]) => a >= 0);
      let cost = 0;
      for (const [a, b] of spans) {
        cost += b - a;
        for (const [c, d] of spans) if (a < c && c < b && b < d) cost += nodes.length;
      }
      if (cost < best) { best = cost; place = i; }
    }
    order.splice(place, 0, id);
  }
  return order;
}

// A vertical spine trades height for a bounded canvas width. Ports on
// both faces are spaced by actual caption height, including long notes.
export function stackedRoutes(nodes, spine, edges, measure, initial, heightLimit) {
  if (nodes.length > 48 || edges.length > 80) return;
  const loops = new Map(), links = [];
  for (const edge of edges) {
    if (edge.from !== edge.to) links.push(edge);
    else if (loops.has(edge.from)) return;
    else loops.set(edge.from, edge);
  }
  const order = orderStack(spine, nodes, links);
  const cards = order.map(id => nodes.find(node => node.id === id));
  const width = Math.max(...cards.map(n => n.width), ...[...loops.values()].map(e => measure(e).width + 96));
  // A label station owns a row in the gutter, not space inside the
  // state. Keep inner stations on the sides and turn the others onto
  // the top and bottom faces, nearest to farthest from each corner.
  const rows = initial ? cards.map(c => ({ ...c })) : cards;
  const { channels, extents } = sideChannels(rows, links, measure);

  if (initial) {
    for (const [i, card] of cards.entries()) {
      const row = rows[i];
      card.height = Math.min(heightLimit(card), row.height);
      row.above = row.below = card.height / 2;
      for (const sign of [-1, 1]) {
        const ports = [...channels.values()].filter(t => t.sign === sign && (t.a === i || t.b === i));
        if (!ports.length) continue;
        const marker = card.id === initial && sign < 0;
        if (!fanPorts(ports, i, row, width, card.height, marker)) return;
      }
    }
  }
  const left = Math.max(48, extents[0]);
  const paths = new Map();
  const gap = initial ? 18 : 36;
  let y = gap;
  for (const [i, card] of cards.entries()) {
    const loop = loops.get(card.id);
    // The self-loop sits above the card between the two banks.
    // Its caption can share a row with the outer stations.
    if (loop) y += initial ? Math.max(0, measure(loop).height + 44 + card.height / 2 - rows[i].above)
      : measure(loop).height + 60;
    const cy = y + (initial ? rows[i].above : card.height / 2);
    Object.assign(card, { x: left, y: cy - card.height / 2, width, cx: left + width / 2, cy });
    if (loop) {
      const { width: w, height } = measure(loop);
      const inset = initial ? 44 : 24;
      const top = card.y - height / 2 - (initial ? 22 : 30), a = left + inset, b = left + width - inset;
      paths.set(loop, { points: [[a, card.y], [a, top], [b, top], [b, card.y]], segment: 1,
        label: { x: card.cx - w / 2, y: top - height / 2, width: w, height } });
    }
    y = cy + (initial ? rows[i].below : card.height / 2) + gap;
  }
  for (const [edge, track] of channels) {
    const route = channelRoute(track, cards[track.a], cards[track.b]);
    for (const start of [true, false]) {
      const turn = start ? track.startTurn : track.endTurn;
      if (!turn) continue;
      const point = start ? route.points[0] : route.points.at(-1);
      point[0] -= track.sign * turn.inset;
      const card = cards[start ? track.a : track.b];
      const port = [point[0], card.cy + turn.dy * card.height / 2];
      if (start) {
        route.points.unshift(port);
        route.segment = 1;
      } else route.points.push(port);
    }
    paths.set(edge, route);
  }
  return { paths, contentRight: left + width + extents[1], contentBottom: y };
}

// Keep the side-channel order but center the span of port baselines.
// Above and below the center, fan outwards from the nearest corner.
function fanPorts(ports, index, row, width, height, marker) {
  const stations = ports.map(track => ({
    track, key: track.a === index ? 'start' : 'end', radius: track.a === index ? track.height / 2 : 6,
  }));
  stations.sort((a, b) => a.track[a.key] - b.track[b.key]);
  let y = 0;
  for (const station of stations) {
    station.offset = y + station.radius;
    y += 2 * station.radius + 10;
  }
  const center = (stations[0].offset + stations.at(-1).offset) / 2;
  const limit = height / 2 - 8;
  for (const dy of [-1, 1]) {
    const half = stations.filter(s => (s.offset < center ? -1 : 1) === dy);
    if (dy < 0) half.reverse();
    let next = marker ? 10 : -Infinity, inset = 18;
    for (const { track, key, radius, offset } of half) {
      let distance = Math.max(Math.abs(offset - center), next + radius);
      if (distance > limit) {
        if (inset > width / 2 - 10) return false;
        distance = Math.max(distance, height / 2 + 36);
        track[key + 'Turn'] = { inset, dy };
        inset += 18;
      }
      track[key] = dy * distance;
      next = distance + radius + 10;
      const extent = dy > 0 ? 'below' : 'above';
      row[extent] = Math.max(row[extent], distance + radius);
    }
  }
  return true;
}
