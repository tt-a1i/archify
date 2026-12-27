import { hasAuthoredLabelPlacement } from '../shared/geometry.mjs';
import { DESKTOP_READER_DIAGRAM_WIDTH, MIN_PROJECTED_NODE_TEXT_PX } from '../shared/desktop-readability.mjs';
import { hasAuthoredRouteGeometry } from '../architecture/routing-geometry.mjs';
import { canSearchGrid, inspectGridRoutes } from '../architecture/grid-crossings.mjs';
import { addVerifiedSceneRepair } from '../shared/reference-repair.mjs';
import { domainOrders } from './domain-placement.mjs';

// The Class and ER schemas admit rows and columns 0 through 12. A partial
// placement still belongs to the author, including a single coordinate.
export const MAX_GRID_BANDS = 13;
const hubDegree = 4;

// The router treats any via array as a complete path, even if it is empty.
export function withoutEmptyVia(edge) {
  if (!Array.isArray(edge.via) || edge.via.length) return edge;
  const { via, ...automatic } = edge;
  return automatic;
}

function freeGrid(diagram, boxes) {
  return !diagram.meta?.viewBox && boxes.length > 0 && boxes.length <= MAX_GRID_BANDS * MAX_GRID_BANDS
    && boxes.every(box => box.pos === undefined)
    && (diagram.relationships ?? []).every(edge => !hasAuthoredRouteGeometry(withoutEmptyVia(edge))
      && !hasAuthoredLabelPlacement(edge) && [edge.fromSide, edge.toSide].every(side => !side || side === 'auto'));
}

export function needsGridPlacement(diagram, boxes) {
  return boxes.every(box => box.row === undefined && box.col === undefined) && freeGrid(diagram, boxes);
}

// The original grid remains authoritative. Offer a single verified alternative
// only when a full set of cells is the only geometry the author would release.
export function offerGridRepair(diagram, collection, errors, verify) {
  const boxes = diagram[collection];
  if (!canSearchGrid(boxes.length, diagram.relationships ?? []) || !freeGrid(diagram, boxes)
    || !boxes.every(box => Number.isInteger(box.row) && Number.isInteger(box.col))
    || errors.some(issue => !issue.code.startsWith('composition/') || issue.evidence.verifiedRepair)) return;
  const crossing = errors.find(issue => issue.code === 'composition/proper-crossing');
  if (!crossing) return;
  const changes = boxes.flatMap((_, index) => ['row', 'col'].map(field =>
    ({ op: 'remove', path: `/${collection}/${index}/${field}` })));
  if (!verify(changes)) return;
  addVerifiedSceneRepair(diagram, [crossing], {
    kind: 'optional-grid-placement', changes,
    condition: `If every grid cell is flexible, use automatic placement for all ${collection}. To remove row and col, `,
  });
}

// Compare complete drawings, including markers and labels, only when
// the estimated best arrangement still has a problem. If none passes,
// the ordinary validator reports the best estimate's actual errors.
export function selectGridPlan(placements, compile, retry, fallback) {
  let best, fewest = Infinity, conflicts = Infinity;
  function tryAlternate(build) {
    const next = build?.();
    if (!next?.automaticGridFits()) return;
    // Count all visible crossings, even at branches with a common end.
    const routes = inspectGridRoutes(next.plan, next.relationships);
    if (routes?.crossings !== 0) return;
    if (fewest === Infinity) return next;
    const previous = inspectGridRoutes(best.plan, best.relationships);
    if (routes.bends <= previous.bends && routes.maxBends <= previous.maxBends) return next;
  }
  for (const [index, placement] of placements.entries()) {
    // If both leading estimates fail, try a different search before
    // routing more permutations of the same grid.
    if (index === 2 && retry && fewest === Infinity) {
      const alternate = tryAlternate(retry);
      retry = undefined;
      if (alternate) return alternate;
    }
    const candidate = compile(placement);
    if (placements.length === 1) return candidate;
    best ??= candidate;
    if (!candidate.automaticGridFits()) continue;
    const crossings = inspectGridRoutes(candidate.plan, candidate.relationships)?.crossings ?? Infinity;
    if (crossings > fewest) continue;
    const obstacles = candidate.gridConflicts?.() ?? 0;
    if (crossings < fewest || obstacles < conflicts) {
      fewest = crossings;
      conflicts = obstacles;
      best = candidate;
    }
    if (!fewest && !conflicts) break;
  }
  // Reserve the narrower grid for layouts that still fail or cross.
  return fewest ? tryAlternate(retry) ?? tryAlternate(fallback) ?? best : best;
}

function indexedEdges(boxes, relationships, labelGap) {
  const ids = new Map(boxes.map(({ id }, i) => [id, i]));
  return relationships.map(edge => ({
    from: ids.get(edge.from), to: ids.get(edge.to), gap: labelGap?.(edge),
    generalization: edge.kind === 'realization' || edge.kind === 'inheritance',
  })).filter(({ from, to }) => from !== undefined && to !== undefined && from !== to);
}

// Stable breadth-first orders put disconnected components together and give
// hubs a chance to sit on either side of their neighbours.
function initialOrders(count, links) {
  const input = Array.from({ length: count }, (_, i) => i);
  const neighbours = input.map(() => []);
  for (const { from, to } of links) {
    neighbours[from].push(to);
    neighbours[to].push(from);
  }
  const byDegree = (a, b) => neighbours[b].length - neighbours[a].length;
  const seen = new Set();
  for (const root of [...input].sort(byDegree)) {
    if (seen.has(root)) continue;
    const queue = [root];
    seen.add(root);
    for (const current of queue) {
      for (const next of neighbours[current].sort(byDegree)) {
        if (seen.has(next)) continue;
        seen.add(next);
        queue.push(next);
      }
    }
  }
  const orders = [input, [...seen], [...seen].reverse()].map(order => ({ order }));
  if (links.length >= count && canSearchGrid(count, links)) {
    // Depth first keeps chains close when a breadth-first layer is
    // crowded with unrelated leaves.
    const visited = new Set();
    function visit(i) {
      if (visited.has(i)) return;
      visited.add(i);
      for (const next of neighbours[i]) visit(next);
    }
    for (const i of seen) visit(i);
    orders.push({ order: [...visited], centreHubs: true });
  }
  return orders;
}

// Compare cells cheaply before doing actual port, marker and label work.
// A crossed pair costs more than several diagonal links, and putting a
// supertype below its children costs more than any one crossing.
export function gridCost(boxes, links, grid, cols, rows, widthLimit, { centreHubs, sameRowPenalty = 110, clusterHubs } = {}) {
  const x = [], y = [];
  const widths = Array(cols), heights = Array(rows);
  const gaps = links.some(link => link.gap) ? Array(cols - 1) : null;
  const degree = boxes.map(() => 0);
  const children = new Map(), pairs = [];
  for (const [i, { from, to, generalization }] of links.entries()) {
    degree[from]++;
    degree[to]++;
    if (generalization) {
      if (!children.has(to)) children.set(to, []);
      children.get(to).push(from);
    }
    for (const [j, other] of links.slice(0, i).entries()) {
      if (from !== other.from && from !== other.to && to !== other.from && to !== other.to) pairs.push(i, j);
    }
  }
  const boxWidth = boxes.map(box => box.width), boxHeight = boxes.map(box => box.height);
  const linkFrom = links.map(link => link.from), linkTo = links.map(link => link.to);
  const linkGeneral = links.map(link => link.generalization);
  const busy = links.map(({ from, to }) => clusterHubs && degree[from] >= hubDegree && degree[to] >= hubDegree);
  const families = [...children].filter(([, group]) => group.length >= 2);
  const independent = Int32Array.from(pairs);
  // Each link's ends and bounds, refreshed per order for the crossing pass.
  const ends = new Float64Array(links.length * 8);
  const stepCost = clusterHubs ? 4 : 2.5;
  const turnCost = clusterHubs ? 10 : 5.5;
  return (order, cutoff = Infinity) => {
    heights.fill(0);
    widths.fill(0);
    let cost = 0;
    for (let slot = 0, col = 0, row = 0; slot < order.length; slot++, col++) {
      if (col === cols) {
        col = 0;
        row++;
      }
      const i = order[slot];
      if (i < 0) continue;
      x[i] = col;
      y[i] = row;
      widths[col] = Math.max(widths[col], boxWidth[i]);
      heights[row] = Math.max(heights[row], boxHeight[i]);
      cost += Math.abs(i - slot) * 0.01;
      if (centreHubs && degree[i] >= 4) {
        cost += (Math.abs(2 * col - cols + 1) + Math.abs(2 * row - rows + 1)) * Math.min(5, degree[i] - 2);
      }
    }
    if (gaps) {
      gaps.fill(grid.gapX);
      for (const { from, to, gap } of links) {
        if (gap && Math.abs(x[from] - x[to]) === 1) {
          const index = Math.min(x[from], x[to]);
          gaps[index] = Math.max(gaps[index], gap);
        }
      }
    }
    let gapSum = 0, widthSum = 0, heightSum = 0;
    if (gaps) for (const gap of gaps) gapSum += gap;
    for (const w of widths) widthSum += w;
    for (const h of heights) heightSum += h;
    const width = grid.origin[0] + 24 + (gaps ? gapSum : (cols - 1) * grid.gapX) + widthSum;
    const height = grid.origin[1] + 58 + (rows - 1) * grid.gapY + heightSum;
    cost += Math.max(0, width - widthLimit) * 1.5 + Math.max(0, height - width * 0.76) * 0.035
      + width * height / 90000 + (order.length - boxes.length) * 1.5;
    // Every term is non-negative, so a partial sum past the cutoff is final.
    if (cost >= cutoff) return cost;
    for (let l = 0; l < linkFrom.length; l++) {
      const from = linkFrom[l], to = linkTo[l];
      const x1 = x[from], y1 = y[from], x2 = x[to], y2 = y[to];
      const dx = x2 - x1, dy = y2 - y1;
      const across = Math.abs(dx), down = Math.abs(dy);
      const distance = across + down;
      // A long connection between two busy types competes with the
      // branches at both ends. Prefer short links and direct approaches.
      if (busy[l]) cost += 2 * stepCost * distance;
      cost += distance * stepCost + (across && down ? turnCost : 0)
        + 3 * (Math.max(0, across - 1) + Math.max(0, down - 1));
      if ((!across || !down) && distance > 1) {
        const step = dx ? Math.sign(dx) : Math.sign(dy) * cols;
        const start = y1 * cols + x1;
        for (let j = 1; j < distance; j++) if (order[start + j * step] >= 0) cost += 17;
      }
      if (linkGeneral[l]) cost += (dy > 0 ? 110 + dy * 18 : dy === 0 ? sameRowPenalty : 0) + across * 1.5;
      else cost += (dx < 0 ? 0.25 : 0) + (dy < 0 ? 0.18 : 0);
      if (cost >= cutoff) return cost;
      const e = l * 8;
      ends[e] = x1;
      ends[e + 1] = y1;
      ends[e + 2] = x2;
      ends[e + 3] = y2;
      ends[e + 4] = Math.min(x1, x2);
      ends[e + 5] = Math.max(x1, x2);
      ends[e + 6] = Math.min(y1, y2);
      ends[e + 7] = Math.max(y1, y2);
    }
    for (const [parent, group] of families) {
      let first = rows, last = 0, sum = 0;
      for (const child of group) {
        first = Math.min(y[child], first);
        last = Math.max(y[child], last);
        sum += x[child];
      }
      cost += 18 * (last - first) + Math.abs(sum / group.length - x[parent]) * 10;
    }
    // Crossings can only add cost. During a swap trial skip the remaining
    // pairs as soon as the candidate cannot beat the best order so far.
    if (cost >= cutoff) return cost;
    for (let k = 0; k < independent.length; k += 2) {
      const p = independent[k] * 8, q = independent[k + 1] * 8;
      // Segments that properly cross always have overlapping bounds.
      if (ends[p + 5] < ends[q + 4] || ends[q + 5] < ends[p + 4]
        || ends[p + 7] < ends[q + 6] || ends[q + 7] < ends[p + 6]) continue;
      const ax = ends[p], ay = ends[p + 1], bx = ends[p + 2], by = ends[p + 3];
      const cx = ends[q], cy = ends[q + 1], dx = ends[q + 2], dy = ends[q + 3];
      if (((bx - ax) * (cy - ay) - (by - ay) * (cx - ax)) * ((bx - ax) * (dy - ay) - (by - ay) * (dx - ax)) < 0
        && ((dx - cx) * (ay - cy) - (dy - cy) * (ax - cx)) * ((dx - cx) * (by - cy) - (dy - cy) * (bx - cx)) < 0) {
        cost += 38;
        if (cost >= cutoff) return cost;
      }
    }
    return cost;
  };
}

function improve(order, cost, canSwap) {
  const swap = (a, b) => { [order[a], order[b]] = [order[b], order[a]]; };
  let best = cost(order);
  for (let pass = 0; pass < 6; pass++) {
    let changed = false;
    for (let a = 0; a < order.length; a++) {
      let partner = a;
      for (let b = a + 1; b < order.length; b++) {
        if (canSwap && !canSwap(order[a], order[b])) continue;
        swap(a, b);
        const next = cost(order, best);
        swap(a, b);
        if (next < best - 0.0001) {
          best = next;
          partner = b;
        }
      }
      if (a !== partner) {
        swap(a, partner);
        changed = true;
      }
    }
    if (!changed) break;
  }
}

function assignCells(order, cols) {
  const cells = [];
  order.forEach((index, slot) => {
    if (index >= 0) cells[index] = { row: Math.floor(slot / cols), col: slot % cols };
  });
  return cells;
}

// A greedy swap can't free two occupied lanes if the first move costs
// more than it saves. Use a short tabu search: allow uphill moves, but
// keep the two moved types in place for the next two steps.
function exploreSwaps(order, cost) {
  const freeAt = [];
  const swap = (a, b) => { [order[a], order[b]] = [order[b], order[a]]; };
  let best = order.slice(), lowest = cost(order);
  for (let step = 0; step < 64; step++) {
    let left, right, value = Infinity;
    for (let a = 0; a < order.length; a++) {
      if (freeAt[order[a]] > step) continue;
      for (let b = a + 1; b < order.length; b++) {
        if (order[a] === order[b] || freeAt[order[b]] > step) continue;
        swap(a, b);
        const next = cost(order, value);
        swap(a, b);
        if (next < value - 0.0001) {
          left = a;
          right = b;
          value = next;
        }
      }
    }
    if (left === undefined) break;
    for (const i of [order[left], order[right]]) if (i >= 0) freeAt[i] = step + 3;
    swap(left, right);
    if (value < lowest) {
      lowest = value;
      best = order.slice();
    }
  }
  improve(best, cost);
  return best;
}

export function compactGridPlacement(boxes, relationships, grid, minimumFont, { clusterHubs = false } = {}) {
  const count = boxes.length;
  if (relationships.length < count || !canSearchGrid(count, relationships)) return;
  const degree = new Map(boxes.map(box => [box.id, { total: 0, outgoing: 0 }]));
  if (degree.size !== count) return;
  for (const { from, to } of relationships) {
    if (from === to || !degree.has(from) || !degree.has(to)) return;
    degree.get(from).total++;
    degree.get(to).total++;
    degree.get(from).outgoing++;
  }
  // Long labels can crowd out the fourth column between two hubs.
  // Only explore a narrower arrangement if a link joins two busy types.
  const columns = Math.min(4, Math.ceil(Math.sqrt(count)));
  if (clusterHubs && (columns <= 3 || !relationships.some(({ from, to }) =>
    degree.get(from).total >= hubDegree && degree.get(to).total >= hubDegree))) return;
  // Put hubs and the largest types first so declaration order doesn't
  // choose which side of a busy corridor gets the most space.
  const sorted = boxes.slice().sort((a, b) => degree.get(b.id).total - degree.get(a.id).total
    || degree.get(b.id).outgoing - degree.get(a.id).outgoing || b.height - a.height || b.width - a.width);
  const links = indexedEdges(sorted, relationships).sort((a, b) => a.from - b.from || a.to - b.to);
  const cols = clusterHubs ? 3 : columns;
  const rows = Math.floor(count / cols) + 1; // leave at least one empty slot
  const order = initialOrders(count, links)[1].order;
  while (order.length < rows * cols) order.push(-1);
  const limit = minimumFont * DESKTOP_READER_DIAGRAM_WIDTH / MIN_PROJECTED_NODE_TEXT_PX;
  // A subtype may temporarily pass beside its parent during a swap,
  // but the finished plan must still have every parent above its children.
  const cost = gridCost(sorted, links, grid, cols, rows, limit, { centreHubs: true, sameRowPenalty: 8, clusterHubs });
  const cells = centreParents(assignCells(exploreSwaps(order, cost), cols), links);
  if (links.some(link => link.generalization && cells[link.from].row <= cells[link.to].row)) return;
  return boxes.map(box => cells[sorted.indexOf(box)]);
}

// With an even number of siblings the centre of a hierarchy can be
// between two columns. Only span columns still empty in the parent row.
function centreParents(cells, links) {
  const children = new Map();
  for (const { from, to, generalization } of links) {
    if (!generalization) continue;
    if (!children.has(to)) children.set(to, []);
    children.get(to).push(cells[from]);
  }
  for (const [parent, group] of children) {
    const cell = cells[parent];
    if (group.length < 2 || group[0].row <= cell.row || !group.every(c => c.row === group[0].row)) continue;
    const cols = group.map(child => child.col);
    const centre = (Math.min(...cols) + Math.max(...cols)) / 2;
    if (Math.abs(centre - cell.col) === 0.5 && !cells.some(c => c !== cell && c.row === cell.row
      && Math.floor(c.col) <= Math.ceil(centre) && Math.ceil(c.col) >= Math.floor(centre))) cell.col = centre;
  }
  return cells;
}

function domainCandidates(boxes, links, grid, minCols, maxCols, widthLimit, search) {
  const candidates = new Map();
  const canSwap = (a, b) => a >= 0 && b >= 0 && boxes[a].tag === boxes[b].tag;
  for (const { order, cols } of domainOrders(boxes, minCols, maxCols, MAX_GRID_BANDS, search)) {
    if (!search) return [assignCells(order, cols)];
    const cost = gridCost(boxes, links, grid, cols, order.length / cols, widthLimit);
    improve(order, cost, canSwap);
    const key = cols + ':' + order.join(',');
    candidates.set(key, { cols, order, value: cost(order) });
  }
  const ranked = [...candidates.values()].sort((a, b) => a.value - b.value);
  const alternate = ranked.find(item => item.cols !== ranked[0].cols);
  if (alternate && alternate.value <= ranked[0].value + 100) {
    ranked.splice(1, 0, ...ranked.splice(ranked.indexOf(alternate), 1));
  }
  return ranked.slice(0, 8).map(({ order, cols }) => assignCells(order, cols));
}

// Two hubs with many shared peers need a channel on each side of the
// peers. Keep their own row clear for a direct relationship. Private
// branches stay in their hub's column, outside the shared corridors.
function* pairedHubGrids(count, links) {
  if (count > MAX_GRID_BANDS || links.length < count) return;
  const neighbours = Array.from({ length: count }, () => new Set());
  for (const { from, to } of links) {
    neighbours[from].add(to);
    neighbours[to].add(from);
  }
  const hubs = [...neighbours.keys()].sort((a, b) => neighbours[b].size - neighbours[a].size).slice(0, 2);
  const shared = [...neighbours.keys()].filter(i => hubs.every(h => neighbours[h].has(i)));
  if (shared.length < 3) return;
  const row = Math.ceil(shared.length / 2);
  const cells = Array(count);
  shared.forEach((id, i) => { cells[id] = { col: 1, row: i < row ? i : i + 1 }; });
  hubs.forEach((id, i) => { cells[id] = { col: i * 2, row }; });
  for (const direction of [1, -1]) {
    const grid = cells.slice();
    for (const hub of hubs) {
      const queue = [hub];
      let next = row;
      for (const parent of queue) {
        for (const id of neighbours[parent]) {
          if (grid[id]) continue;
          next += direction;
          grid[id] = { col: cells[hub].col, row: next };
          queue.push(id);
        }
      }
    }
    if (!grid.includes(undefined) && grid.every(cell => cell.row >= 0 && cell.row < MAX_GRID_BANDS)) yield grid;
  }
}

export function placementCandidates(boxes, relationships, grid, minimumFont, maximumFont = minimumFont, labelGap) {
  const count = boxes.length;
  const links = indexedEdges(boxes, relationships, labelGap);
  const seeds = initialOrders(count, links);
  const widths = boxes.map(box => box.width);
  const limit = font => font * DESKTOP_READER_DIAGRAM_WIDTH / MIN_PROJECTED_NODE_TEXT_PX;
  const minCols = Math.ceil(count / MAX_GRID_BANDS);
  const maxCols = Math.min(count, 5, Math.ceil(Math.sqrt(count * 1.75)));
  const search = canSearchGrid(count, links);
  const tags = boxes.map(box => box.tag).filter(Boolean);
  if (new Set(tags).size < tags.length) {
    const placements = domainCandidates(boxes, links, grid, minCols, Math.max(minCols, maxCols),
      limit(minimumFont), search);
    if (placements.length) return placements;
  }
  // Keep pairwise search bounded. Large catalogues retain adjacent components
  // and the same measured grid without paying for a swap search.
  if (!search) {
    const cols = Math.max(minCols, Math.min(4, Math.floor((limit(minimumFont) - grid.origin[0] - 24 + grid.gapX)
      / (Math.max(...widths) + grid.gapX))));
    return [assignCells(seeds[1].order, cols)];
  }
  const candidates = [];
  for (let cols = minCols; cols <= maxCols; cols++) {
    if (cols === 1 && (count > 4 || links.length >= count) && !links.every(link => link.generalization)) continue;
    const leastWidth = grid.origin[0] + 24 + Math.max(...widths) + (cols - 1) * (grid.gapX + Math.min(...widths));
    if (cols > Math.max(2, minCols) && leastWidth > limit(maximumFont)) continue;
    const rowsNeeded = Math.ceil(count / cols);
    const spareRow = links.length >= count && count % cols === 0;
    for (let rows = rowsNeeded; rows <= Math.min(MAX_GRID_BANDS, rowsNeeded + Number(spareRow)); rows++) {
      const cost = gridCost(boxes, links, grid, cols, rows, limit(minimumFont));
      for (const seed of seeds) {
        const order = [...seed.order, ...Array(rows * cols - count).fill(-1)];
        // Explore a second objective on the chain order only. Rank the
        // resulting layout on the same scale as the three other orders.
        improve(order, seed.centreHubs ? gridCost(boxes, links, grid, cols, rows, limit(minimumFont), seed) : cost);
        const value = cost(order);
        const cells = centreParents(assignCells(order, cols), links);
        const inverted = links.filter(link => link.generalization && cells[link.from].row <= cells[link.to].row).length;
        candidates.push({ cols, value, cells, inverted, centreHubs: seed.centreHubs });
      }
    }
  }
  candidates.sort((a, b) => a.inverted - b.inverted || a.value - b.value);
  const unique = [...new Map(candidates.map(item => [JSON.stringify(item.cells), item])).values()];
  const ranked = unique.filter(item => item.inverted === unique[0].inverted);
  const ordinary = ranked.filter(item => !item.centreHubs);
  const best = ordinary[0] ?? ranked[0];
  const alternate = ordinary.find(item => item.cols !== best.cols);
  if (alternate) ordinary.splice(1, 0, ...ordinary.splice(ordinary.indexOf(alternate), 1));
  const balanced = ranked.find(item => item.centreHubs);
  const choices = ordinary.slice(0, 4);
  if (balanced) choices.splice(balanced.value < best.value ? 0 : 1, 0, balanced);
  const options = choices.map(item => item.cells);
  if (labelGap) options.push(...pairedHubGrids(count, links));
  // Rotating a cyclic or dense grid can expose a free port for the
  // longest return without changing neighbours. Never invert a hierarchy.
  if (links.length >= count && !links.some(link => link.generalization)) {
    const lastRow = Math.max(...best.cells.map(cell => cell.row));
    options.push(best.cells.map(({ row, col }) => ({ row: lastRow - row, col: best.cols - 1 - col })));
  }
  // A wide middle channel gives dense two-bank graphs an alternative to
  // weaving through intermediate tables. Fold each bank's last peer onto
  // the opposite side so the long return links can use the outside faces.
  if (count % 2 === 0 && count >= 4 && links.length >= count && !links.some(link => link.generalization)) {
    const half = count / 2;
    const bank = widths.slice(0, half).map((_, i) => Math.max(widths[i], widths[count - i - 1]));
    if (bank.reduce((sum, w) => sum + w + grid.gapX, grid.origin[0]) <= limit(maximumFont)) {
      const cells = boxes.map((_, i) => i < half ? { row: 0, col: i } : { row: 2, col: count - i - 1 });
      [cells[half - 1], cells[half]] = [cells[half], cells[half - 1]];
      options.push(cells);
    }
  }
  return options;
}
