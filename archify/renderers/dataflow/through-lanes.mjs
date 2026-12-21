import { rowTops } from './stage-rows.mjs';

const pitch = rowTops[1] - rowTops[0];
const bend = 48, crossing = 160;
// As in orderStages, charge three crossings for an order inversion.
// A displaced lane needs both an approach and a departure.
const inversion = 3 * crossing, turn = 2 * bend;
const lastRow = rowTops.length - 1;

// The stage solver sees the prefix on the left. Once both ends are
// known, price a long flow on each free row or half-row it could use
// all the way across. Account for the crossings on entry and exit too.
function laneCost(edge, rows, reserve) {
  const { from, to, left, right, obstacles, vertical, earlier } = edge;
  const a = rows[from], b = rows[to];
  let best = Infinity;
  for (let lane = -0.5; lane <= lastRow + 0.5; lane += 0.5) {
    const turns = (lane === a ? 0 : 2) + (lane === b ? 0 : 2);
    let cost = (Math.abs(a - lane) + Math.abs(b - lane)) * pitch + turns * turn;
    // A vertical fork consumes the half-row tracks at its branches.
    // Prefer an empty row or the outer gutters for passing traffic.
    if (reserve) {
      const between = !Number.isInteger(lane);
      if (between && lane > 0 && lane < lastRow) continue;
      if (earlier.some(other => other.lane === lane)) continue;
      if (between && a !== b) cost += crossing;
    }
    if (cost >= best || obstacles.some(i => rows[i] === lane)) continue;
    for (const side of vertical) {
      if ((rows[side.from] - lane) * (rows[side.to] - lane) < 0) cost += reserve ? crossing : inversion;
    }
    for (const other of earlier) {
      if (other.lane === lane) cost += 2 * crossing;
      const start = Math.max(left, other.left), end = Math.min(right, other.right);
      for (let i = start; i < end; i++) {
        const p = i === left ? a : lane;
        const q = i + 1 === right ? b : lane;
        const x = i === other.left ? rows[other.from] : other.lane;
        const y = i + 1 === other.right ? rows[other.to] : other.lane;
        if ((p - x) * (q - y) < 0) cost += inversion;
      }
    }
    if (cost < best) {
      best = cost;
      edge.lane = lane;
    }
  }
  return best;
}

function crowdedFork(vertical, long) {
  if (vertical.length < 3 || long.length < 2) return false;
  const branches = new Map();
  for (const { from, to, left } of vertical) {
    if (!branches.has(from)) branches.set(from, new Set());
    const targets = branches.get(from);
    targets.add(to);
    if (targets.size >= 3 && long.filter(edge => edge.left < left && left < edge.right).length >= 2) return true;
  }
  return false;
}

function scoreGrid(groups, vertical, adjacent, long, reserve) {
  // An aligned transfer beside the fork must share a face with a
  // through path departing from (or arriving at) the same card.
  const branches = new Set(vertical.flatMap(v => [v.from, v.to]));
  const shared = reserve ? adjacent.filter(({ from, to }) =>
    (branches.has(to) && long.some(e => e.from === from))
    || (branches.has(from) && long.some(e => e.to === to))) : [];
  const pairs = [];
  for (const [i, a] of adjacent.entries()) {
    for (const b of adjacent.slice(0, i)) if (a.left === b.left) pairs.push([a, b]);
  }
  for (const [i, edge] of long.entries()) {
    const { left, right } = edge;
    edge.obstacles = groups.slice(left + 1, right).flat();
    edge.vertical = vertical.filter(v => v.left > left && v.left < right);
    edge.earlier = adjacent.concat(long.slice(0, i)).filter(e => e.right > left && e.left < right);
  }
  return (rows, limit) => {
    let cost = 0;
    for (const { from, to, left } of vertical) {
      const a = rows[from], b = rows[to];
      cost += Math.abs(b - a) * pitch + (a > b ? bend : 0);
      for (const i of groups[left]) if ((rows[i] - a) * (rows[i] - b) < 0) cost += inversion;
    }
    for (const { from, to } of adjacent) {
      const span = Math.abs(rows[from] - rows[to]);
      if (span) cost += span * pitch + 2 * turn;
    }
    for (const { from, to } of shared) {
      if (rows[from] === rows[to]) cost += 2 * crossing;
    }
    for (const [a, b] of pairs) {
      const x = rows[a.from], y = rows[a.to], u = rows[b.from], v = rows[b.to];
      if ((x - u) * (y - v) < 0) cost += inversion;
      else if ((a.from === b.from || a.to === b.to) && (x - y) * (u - v) > 0) cost += crossing;
    }
    for (const edge of long) {
      if (cost >= limit) break;
      cost += laneCost(edge, rows, reserve);
    }
    return cost;
  };
}

// Try moves within one stage, including unused slots. A short tabu
// list permits a temporary regression without immediately undoing it.
function explore(rows, groups, score) {
  const moves = [];
  for (const group of groups) {
    for (const [i, a] of group.entries()) {
      for (const b of group.slice(0, i)) moves.push({ a, b });
    }
    if (group.length <= lastRow) {
      for (const a of group) for (let row = 0; row <= lastRow; row++) moves.push({ a, row, group });
    }
  }
  const freeAt = rows.map(() => []);
  let best = score(rows, Infinity), order;
  for (let step = 0; step < 20; step++) {
    let next, lowest = Infinity;
    for (const { a, b, row, group } of moves) {
      if (group?.some(i => rows[i] === row)) continue;
      const from = rows[a], to = row ?? rows[b];
      rows[a] = to;
      if (b !== undefined) rows[b] = from;
      const cost = score(rows, lowest);
      rows[a] = from;
      if (b !== undefined) rows[b] = to;
      if (cost >= lowest || (cost >= best && (freeAt[a][to] > step || freeAt[b]?.[from] > step))) continue;
      next = { a, b, from, to };
      lowest = cost;
    }
    if (!next) break;
    const { a, b, from, to } = next;
    freeAt[a][from] = step + 4;
    rows[a] = to;
    if (b !== undefined) {
      freeAt[b][to] = step + 4;
      rows[b] = from;
    }
    if (lowest < best) {
      best = lowest;
      order = rows.slice();
    }
  }
  return order;
}

export function* throughLaneOrders(nodes, { stages, flows }, { reserve = false } = {}) {
  const groups = stages.map(() => []);
  const index = new Map();
  nodes.forEach(({ id, stage }, i) => {
    index.set(id, i);
    groups[stage].push(i);
  });
  const vertical = [], adjacent = [], long = [];
  for (const flow of flows) {
    const a = index.get(flow.from), b = index.get(flow.to);
    if (a === undefined || b === undefined || a === b) continue;
    const [from, to] = nodes[a].stage <= nodes[b].stage ? [a, b] : [b, a];
    const left = nodes[from].stage, right = nodes[to].stage;
    const edges = left === right ? vertical : left + 1 === right ? adjacent : long;
    edges.push({ from, to, left, right });
  }
  if (!long.length) return;
  if (reserve && !crowdedFork(vertical, long)) return;
  const score = scoreGrid(groups, vertical, adjacent, long, reserve);
  const plan = explore(nodes.map(node => node.row), groups, score);
  if (!plan) return;
  // End slots, label clearance, and rounded turns break mirror symmetry.
  yield nodes.map((node, i) => ({ ...node, row: plan[i] }));
  yield nodes.map((node, i) => ({ ...node, row: lastRow - plan[i] }));
}
