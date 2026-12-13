import { hasAuthoredLabelPlacement } from '../shared/geometry.mjs';
import { DESKTOP_READER_DIAGRAM_WIDTH, MIN_PROJECTED_NODE_TEXT_PX } from '../shared/desktop-readability.mjs';
import { hasAuthoredRouteGeometry } from '../architecture/routing-geometry.mjs';
import { inspectGridRoutes } from '../architecture/grid-crossings.mjs';
import { addVerifiedSceneRepair } from '../shared/reference-repair.mjs';
import { domainOrders } from './domain-placement.mjs';

// The Class and ER schemas admit rows and columns 0 through 12. A partial
// placement still belongs to the author, including a single coordinate.
const bands = 13;

function freeGrid(diagram, boxes) {
  return !diagram.meta?.viewBox && boxes.length > 0 && boxes.length <= bands * bands
    && boxes.every(box => box.pos === undefined)
    && (diagram.relationships ?? []).every(edge => !hasAuthoredRouteGeometry(edge.via?.length === 0 ? { ...edge, via: undefined } : edge)
      && !hasAuthoredLabelPlacement(edge) && [edge.fromSide, edge.toSide].every(side => !side || side === 'auto'));
}

export function needsGridPlacement(diagram, boxes) {
  return boxes.every(box => box.row === undefined && box.col === undefined) && freeGrid(diagram, boxes);
}

const canSearch = (count, links) => count <= 28 && links.length <= 36;

// The original grid remains authoritative. Offer a single verified alternative
// only when a full set of cells is the only geometry the author would release.
export function offerGridRepair(diagram, collection, errors, verify) {
  const boxes = diagram[collection];
  if (!canSearch(boxes.length, diagram.relationships ?? []) || !freeGrid(diagram, boxes)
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
export function selectGridPlan(placements, compile) {
  let best, fewest = Infinity, conflicts = Infinity;
  for (const placement of placements) {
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
  return best;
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
  if (links.length >= count && count <= 28 && links.length <= 36) {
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
function gridCost(boxes, links, grid, cols, rows, widthLimit, centreHubs = false) {
  const x = [], y = [];
  const widths = Array(cols), heights = Array(rows);
  const gaps = links.some(link => link.gap) ? Array(cols - 1) : null;
  const degree = boxes.map(() => 0);
  const children = new Map(), independent = [];
  for (const [i, { from, to, generalization }] of links.entries()) {
    degree[from]++;
    degree[to]++;
    if (generalization) {
      if (!children.has(to)) children.set(to, []);
      children.get(to).push(from);
    }
    for (const other of links.slice(0, i)) {
      if (from !== other.from && from !== other.to && to !== other.from && to !== other.to) {
        independent.push([from, to, other.from, other.to]);
      }
    }
  }
  const turn = (a, b, c) => (x[b] - x[a]) * (y[c] - y[a]) - (y[b] - y[a]) * (x[c] - x[a]);
  return (order, cutoff = Infinity) => {
    heights.fill(0);
    widths.fill(0);
    let cost = 0;
    for (let slot = 0; slot < order.length; slot++) {
      const i = order[slot];
      if (i < 0) continue;
      const col = slot % cols, row = Math.floor(slot / cols);
      x[i] = col;
      y[i] = row;
      widths[col] = Math.max(widths[col], boxes[i].width);
      heights[row] = Math.max(heights[row], boxes[i].height);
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
    const width = grid.origin[0] + 24 + (gaps ? gaps.reduce((a, b) => a + b, 0) : (cols - 1) * grid.gapX)
      + widths.reduce((a, b) => a + b, 0);
    const height = grid.origin[1] + 58 + (rows - 1) * grid.gapY + heights.reduce((a, b) => a + b, 0);
    cost += Math.max(0, width - widthLimit) * 1.5 + Math.max(0, height - width * 0.76) * 0.035
      + width * height / 90000 + (order.length - boxes.length) * 1.5;
    for (const { from, to, generalization } of links) {
      const dx = x[to] - x[from], dy = y[to] - y[from];
      const across = Math.abs(dx), down = Math.abs(dy);
      const distance = across + down;
      cost += distance * 2.5 + (across && down ? 5.5 : 0)
        + 3 * (Math.max(0, across - 1) + Math.max(0, down - 1));
      if ((!across || !down) && distance > 1) {
        const step = dx ? Math.sign(dx) : Math.sign(dy) * cols;
        const start = y[from] * cols + x[from];
        for (let j = 1; j < distance; j++) if (order[start + j * step] >= 0) cost += 17;
      }
      if (generalization) cost += (dy >= 0 ? 110 + dy * 18 : 0) + across * 1.5;
      else cost += (dx < 0 ? 0.25 : 0) + (dy < 0 ? 0.18 : 0);
    }
    for (const [parent, group] of children) {
      if (group.length < 2) continue;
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
    for (const [a, b, c, d] of independent) {
      if (turn(a, b, c) * turn(a, b, d) < 0 && turn(c, d, a) * turn(c, d, b) < 0) {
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
  for (const { order, cols } of domainOrders(boxes, minCols, maxCols, bands, search)) {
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

export function placementCandidates(boxes, relationships, grid, minimumFont, maximumFont = minimumFont, labelGap) {
  const count = boxes.length;
  const links = indexedEdges(boxes, relationships, labelGap);
  const seeds = initialOrders(count, links);
  const widths = boxes.map(box => box.width);
  const limit = font => font * DESKTOP_READER_DIAGRAM_WIDTH / MIN_PROJECTED_NODE_TEXT_PX;
  const minCols = Math.ceil(count / bands);
  const maxCols = Math.min(count, 5, Math.ceil(Math.sqrt(count * 1.75)));
  const search = canSearch(count, links);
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
    for (let rows = rowsNeeded; rows <= Math.min(bands, rowsNeeded + Number(spareRow)); rows++) {
      const cost = gridCost(boxes, links, grid, cols, rows, limit(minimumFont));
      for (const seed of seeds) {
        const order = [...seed.order, ...Array(rows * cols - count).fill(-1)];
        // Explore a second objective on the chain order only. Rank the
        // resulting layout on the same scale as the three other orders.
        improve(order, seed.centreHubs ? gridCost(boxes, links, grid, cols, rows, limit(minimumFont), true) : cost);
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
  // Rotating a cyclic or dense grid can expose a free port for the
  // longest return without changing neighbours. Never invert a hierarchy.
  if (links.length >= count && !links.some(link => link.generalization)) {
    const lastRow = Math.max(...best.cells.map(cell => cell.row));
    options.push(best.cells.map(({ row, col }) => ({ row: lastRow - row, col: best.cols - 1 - col })));
  }
  return options;
}
