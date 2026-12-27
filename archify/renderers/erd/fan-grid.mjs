import { GLYPH_HALF_HEIGHT, PORT_INSET } from './grid.mjs';

// Partition a star at its hub. A domain can cross that row only if it
// contains the hub. Keep a single extra foreign key near the split.
function splitPeers(peers, hub, fixedWidth, linked) {
  const byTag = new Map();
  for (const peer of peers) {
    if (!byTag.has(peer.tag)) byTag.set(peer.tag, []);
    byTag.get(peer.tag).push(peer);
  }
  let above = byTag.get(hub.tag) ?? [];
  if (above.length === peers.length) {
    const below = [...peers].sort((a, b) => Number(linked(b)) - Number(linked(a)));
    // Split after a complete pair, placing the hub near the middle.
    above = below.splice(2 * Math.ceil(peers.length / 4));
    return { above, below };
  }
  if (!above.length && !fixedWidth && byTag.size > 1) {
    // The upper ports need space next to the hub's own caption. Only
    // move another domain there when the hub is free to grow.
    const imbalance = group => Math.abs(group.length - peers.length / 2);
    [above] = [...byTag.values()].sort((a, b) =>
      Number(b.some(linked)) - Number(a.some(linked)) || imbalance(a) - imbalance(b));
  }
  return { above, below: peers.filter(peer => !above.includes(peer)) };
}

function domainGroups(peers) {
  const groups = new Map();
  for (const peer of peers) {
    const key = peer.tag || peer;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(peer);
  }
  return [...groups.values()];
}

// Rows are ordered from the hub outwards. Two peers in one row face
// the central corridor. An odd last peer spans both columns and has a
// straight connection to the middle port.
function peerRows(peers, linked, bridge) {
  const groups = domainGroups(peers);
  if (groups.length <= 1 || !peers.some(peer => peer.tag)) {
    const height = table => table.attributes?.length ?? 0;
    const ordered = [...peers].sort((a, b) => height(a) - height(b));
    const items = ordered.filter(peer => !linked(peer));
    const [first, second] = ordered.filter(linked);
    if (first) items.unshift(first);
    if (second) items.splice(2, 0, second); // Same column, adjacent row.
    const rows = [];
    while (items.length) rows.push(items.splice(0, 2));
    return rows;
  }

  // Each domain stays in a solid block. A cross-domain key can run
  // vertically when both linked tables are nearest the hub on the left.
  let left = [], right = [];
  for (const group of groups.sort((a, b) => b.length - a.length)) {
    const column = left.length <= right.length ? left : right;
    group.sort((a, b) => Number(linked(a)) - Number(linked(b)));
    if (bridge) {
      if (group.some(linked)) column.unshift(...group.reverse());
      else column.push(...group);
    } else if (!group.some(linked)) column.unshift(...group);
    else column.push(...(column.some(linked) ? group.reverse() : group));
  }
  if (bridge && right.some(linked)) [left, right] = [right, left];
  return Array.from({ length: Math.max(left.length, right.length) }, (_, i) => [left[i], right[i]]);
}

function linkSides(from, to, spans, hubRow) {
  if (spans.has(from.row) !== spans.has(to.row)) {
    const center = spans.has(from.row) ? from : to;
    const peer = center === from ? to : from;
    const side = peer.col === 0 ? 'left' : 'right';
    const face = center.row < peer.row ? 'top' : 'bottom';
    return center === from ? { fromSide: side, toSide: face } : { fromSide: face, toSide: side };
  }
  if (from.col !== to.col && (from.row < hubRow) === (to.row < hubRow)) {
    const side = from.row < hubRow ? 'top' : 'bottom';
    return { fromSide: side, toSide: side };
  }
}

// Short tables can have more relationships than their vertical faces
// can carry. Try at most two arrangements, with at most 13 peers and
// one link between them. The caller checks the complete routed scene.
export function* fanGrids(tables, relationships, entityW) {
  const count = tables.length;
  if (count < 5 || count > 14 || relationships.length < count - 1 || relationships.length > count) return;
  const adjacent = new Map(tables.map(table => [table.id, new Set()]));
  for (const { from, to } of relationships) {
    if (from === to || !adjacent.has(from) || !adjacent.has(to) || adjacent.get(from).has(to)) return;
    adjacent.get(from).add(to);
    adjacent.get(to).add(from);
  }
  const hub = tables.find(table => adjacent.get(table.id).size === count - 1);
  if (!hub) return;
  const extra = relationships.find(edge => edge.from !== hub.id && edge.to !== hub.id);
  const linked = table => table.id === extra?.from || table.id === extra?.to;
  const fixedWidth = hub.width ?? entityW;
  const { above, below } = splitPeers(tables.filter(table => table !== hub), hub, fixedWidth, linked);
  const fan = { tables, relationships, hub, fixedWidth, extra, linked };
  yield arrangeFan(fan, above, below);

  // When one side is much longer, move one whole domain across the
  // hub. Complete the last pair of the hub's own domain beside it.
  const groups = domainGroups(below.filter(table => table.tag !== hub.tag));
  if (!groups.length) return;
  const partner = above.length % 2 && above[0].tag === hub.tag
    ? above.find(table => !linked(table)) ?? above[0] : undefined;
  const inner = above.filter(table => table !== partner);
  const target = (below.length - inner.length) / 2;
  const distance = group => Math.abs(target - group.length);
  const [closest] = groups.sort((a, b) => distance(a) - distance(b));
  const moved = distance(closest) < target ? closest : [];
  if (partner || moved.length) {
    yield arrangeFan(fan, inner, below.filter(table => !moved.includes(table)), moved, partner);
  }
}

function arrangeFan(fan, above, below, moved = [], partner) {
  const { tables, relationships, hub, fixedWidth, extra, linked } = fan;
  const bridge = [...above, ...moved].filter(linked).length === 1;
  const upper = [...peerRows(above, linked, bridge), ...peerRows(moved, linked, bridge)].reverse();
  const hubRow = upper.length;
  const rows = [...upper, partner ? [partner, hub] : [hub], ...peerRows(below, linked, bridge)];
  if (partner && bridge) {
    // The straight cross-domain link needs the column opposite the partner.
    for (const pair of rows) if (!pair.includes(hub)) pair.reverse();
  }
  const positions = new Map();
  const spans = new Set();
  rows.forEach((pair, row) => {
    if (pair.length === 1) spans.add(row);
    pair.forEach((table, col) => {
      if (table) positions.set(table.id, { row, col });
    });
  });
  const reservedSides = new Map();
  for (const edge of relationships) {
    if (edge === extra) {
      const sides = linkSides(positions.get(edge.from), positions.get(edge.to), spans, hubRow);
      if (sides) reservedSides.set(edge, sides);
      continue;
    }
    const incoming = edge.to === hub.id;
    const { row, col } = positions.get(incoming ? edge.from : edge.to);
    const depth = row - hubRow;
    let side = depth < 0 ? 'top' : 'bottom';
    let facing = spans.has(row) ? (depth < 0 ? 'bottom' : 'top') : col === 0 ? 'right' : 'left';
    // For a fixed narrow hub, divert the nearest pair(s) to its sides.
    const remaining = below.length - 2 * (depth - 1);
    if (depth === 0) {
      side = 'left';
      facing = 'right';
    } else if (!partner && depth > 0 && depth <= 2 && fixedWidth < 2 * (PORT_INSET + (remaining - 1) * GLYPH_HALF_HEIGHT)) {
      side = col === 0 ? 'left' : 'right';
      if (depth === 1) facing = 'top';
    }
    reservedSides.set(edge, incoming ? { fromSide: facing, toSide: side } : { fromSide: side, toSide: facing });
  }
  return {
    cells: tables.map(table => positions.get(table.id)), reservedSides, spans, hub, extra, partner,
    portCount: Math.max(above.length + moved.length, below.length),
    besideCaption: hub.tag && !partner && above[0]?.tag !== hub.tag ? above.length + moved.length : 0,
  };
}
