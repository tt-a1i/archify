import { connectorPath } from '../shared/connector-style.mjs';
import { bankShift, channelPaths, fitPorts } from './architecture-channels.mjs';
import { labelStation, tierCards } from './layered-text.mjs';
import { compactTracks, peerTracks } from './peer-columns.mjs';

// Two facing services flank their common stores. For long, parallel
// requests reserve three distinct sets of tracks. Private dependencies
// can then use the far side of the larger hub without crossing its peers.
function corridors(arch, columns) {
  const column = new Map(columns.flatMap((col, i) => col.map(n => [n.id, i])));
  const across = [[], [], []], vertical = new Map();
  for (const edge of arch.connections) {
    const i = column.get(edge.from), j = column.get(edge.to);
    if (i !== j) {
      if (Math.abs(i - j) !== 1) return;
      across[Math.min(i, j)].push(edge);
      continue;
    }
    const a = columns[i].findIndex(n => n.id === edge.from);
    const b = columns[i].findIndex(n => n.id === edge.to);
    if (Math.abs(a - b) !== 1) return;
    const upper = columns[i][Math.min(a, b)];
    if (!vertical.has(upper)) vertical.set(upper, []);
    const edges = vertical.get(upper);
    if (edges.length === 2) return;
    edges.push({ edge, down: a < b, label: labelStation(edge, 192) });
  }
  const pairs = [[0, 1], [2, 1], [2, 3]].map(([a, b], i) =>
    peerTracks(columns[a], columns[b], b - a, across[i], 0));
  return { pairs, vertical };
}

// Two opposing shafts can carry wider captions at staggered heights.
// Offset each mask away from the other shaft, keeping it on its own.
function verticalPaths(vertical, boxes) {
  const paths = new Map();
  for (const [upper, edges] of vertical) {
    const { width, cx, y, height } = upper;
    const top = y + height;
    edges.sort((a, b) => (b.label?.width ?? 0) - (a.label?.width ?? 0));
    for (const [i, { edge, down, label }] of edges.entries()) {
      const bottom = boxes.get(down ? edge.to : edge.from).y;
      const side = edges.length === 1 ? 0 : i ? 1 : -1;
      const port = cx + side * (width / 2 - 12);
      const points = [[port, top], [port, bottom]];
      if (!down) points.reverse();
      let station;
      if (label) {
        const spare = (width - label.width) / 2;
        const lx = cx + side * Math.max(spare + 4, 22 - spare);
        const cy = (top + bottom) / 2 + side * ((edges[1 - i]?.label?.height ?? 0) + 14) / 2;
        station = { ...label, x: lx - label.width / 2, y: cy - label.height / 2, lx, ly: cy + 3 };
      }
      paths.set(edge, { points, d: connectorPath(points), station,
        side: down ? 'bottom' : 'top', toSide: down ? 'top' : 'bottom' });
    }
  }
  return paths;
}

function alignColumn(column, boxes, channels) {
  const ids = new Set(column.map(c => c.id));
  const incident = new Map();
  for (const [edge, track] of channels) {
    if (ids.has(edge.from) || ids.has(edge.to)) {
      incident.set(edge, { ...track, sign: ids.has(edge.to) ? 1 : -1 });
    }
  }
  const delta = bankShift(boxes, incident, 100);
  for (const b of column) { b.y += delta; b.cy += delta; }
}

export function placeDependencies(arch, { first, last, left, right, shared, branch, leaves }) {
  if (!last.length) return;
  const degree = n => arch.connections.filter(e => e.from === n.id || e.to === n.id).length;
  const middle = [...shared].sort((a, b) => degree(a) - degree(b));
  const groups = [[...first, left, ...branch.slice(0, 1), ...leaves], middle, [right, ...branch.slice(1)], last];
  const widest = Math.max(...arch.connections.map(e => labelStation(e, 192)?.width ?? 0));
  // Allow 20px at either end plus a short run of parallel tracks.
  const width = Math.min(224, Math.floor((1364 - 3 * (widest + 65)) / 8) * 2);
  if (width < 148) return;
  const boxes = tierCards(arch.components, width);
  if (!boxes) return;
  const columns = groups.map(group => group.map(n => boxes.get(n.id)));
  const layout = corridors(arch, columns);
  if (!layout) return;
  const { pairs, vertical } = layout;
  const channels = new Map(pairs.flatMap(p => [...p.channels]));
  const gap = (1364 - 4 * width) / 3;
  const heights = new Map(), spacing = new Map();
  const totals = columns.map((col, i) => {
    let total = 0;
    for (const b of col) {
      b.x = 54 + i * (width + gap);
      b.cx = b.x + width / 2;
      const paths = vertical.get(b);
      const clear = paths ? 48 + paths.reduce((sum, p) => sum + (p.label?.height ?? 0), 0) + (paths.length - 1) * 8
        : i % 2 ? 24 : 56;
      heights.set(b, fitPorts(b, channels, false));
      spacing.set(b, b === col.at(-1) ? 0 : clear);
      total += heights.get(b) + spacing.get(b);
    }
    return total;
  });
  const height = Math.max(...totals);
  for (const [i, col] of columns.entries()) {
    const extra = height - totals[i];
    const hub = boxes.get(i ? right.id : left.id);
    let y = 56;
    for (const b of col) {
      if (b === hub) y += extra * (i ? 0.5 : 0.25);
      b.cy = y + heights.get(b) / 2;
      b.y = b.cy - b.height / 2;
      y += heights.get(b) + spacing.get(b);
      if (b === hub) y += extra * (i ? 0.5 : 0.75);
      if (i % 2 && col.length > 1) y += extra / (col.length - 1);
    }
  }
  for (const i of [0, 2, 3]) alignColumn(columns[i], boxes, channels);
  for (const pair of pairs) if (!compactTracks(pair, boxes, gap)) return;
  return { boxes, router: channelPaths(channels, boxes, 0, verticalPaths(vertical, boxes)) };
}
