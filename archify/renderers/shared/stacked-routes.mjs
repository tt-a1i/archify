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
export function stackedRoutes(nodes, spine, edges, measure, initial) {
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
  const { channels, extents } = sideChannels(cards, links, measure);
  const left = Math.max(48, extents[0]);
  const paths = new Map();
  let y = 36;
  for (const card of cards) {
    const loop = loops.get(card.id);
    if (loop) y += measure(loop).height + 60;
    if (card.id === initial) {
      // Keep the start marker clear of the port bank on the left.
      const shift = card.height / 2 + 22;
      for (const track of channels.values()) {
        if (track.sign > 0) continue;
        if (track.edge.from === initial) track.start += shift;
        if (track.edge.to === initial) track.end += shift;
      }
      card.height += shift * 2;
    }
    Object.assign(card, { x: left, y, width, cx: left + width / 2, cy: y + card.height / 2 });
    if (loop) {
      const { width: w, height } = measure(loop);
      const top = y - height / 2 - 30, a = left + 24, b = left + width - 24;
      paths.set(loop, { points: [[a, y], [a, top], [b, top], [b, y]], segment: 1,
        label: { x: card.cx - w / 2, y: top - height / 2, width: w, height } });
    }
    y += card.height + 36;
  }
  for (const [edge, track] of channels) {
    paths.set(edge, channelRoute(track, cards[track.a], cards[track.b]));
  }
  return { paths, contentRight: left + width + extents[1], contentBottom: y };
}
