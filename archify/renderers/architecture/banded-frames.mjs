import { move } from './structured-subtree-candidates.mjs';
import { READABLE_FRAME_GAP, horizontalLabelClearance } from './routing-geometry.mjs';
import { centers } from './frame-spine.mjs';

const crossingCost = 46;

// Fold a tall chain of disjoint frames into a grid, or line up clients
// and downstream groups on opposite sides of their shared frame.
// Leave nested frames and authored geometry to the existing placement.
function frameBands({ boxes, titles, viewBox: [widthPx, heightPx] }, connections) {
  const groups = titles.boundaries.map(frame => frame.wraps).sort((a, b) => b.length - a.length);
  const members = groups.flat();
  if (!groups.length || members.length !== new Set(members).size || members.some(id => !boxes.has(id))) return;
  const adjacent = new Map([...boxes.keys()].map(id => [id, new Set()]));
  for (const { from, to } of connections) {
    if (from === to || !boxes.has(from) || !boxes.has(to)) return;
    adjacent.get(from).add(to);
    adjacent.get(to).add(from);
  }
  if (groups.length === 1 && groups[0].length >= 4 && groups[0].length <= 10) {
    // Rank the inside of the frame together with its clients and stores.
    // Contracting it to a single vertex hides which paths share a sink.
    const [core] = groups;
    const clients = [], targets = [];
    for (const [id, peers] of adjacent) {
      if (core.includes(id)) continue;
      if (!peers.size || [...peers].some(peer => !core.includes(peer))) return;
      const receives = connections.some(c => c.to === id);
      if (receives && connections.some(c => c.from === id)) return;
      (receives ? targets : clients).push(id);
    }
    const sides = targets.filter(id => adjacent.get(id).size > 1)
      .sort((a, b) => adjacent.get(b).size - adjacent.get(a).size).slice(0, 2);
    const below = targets.filter(id => !sides.includes(id));
    const width = Math.max(clients.length, below.length, Math.ceil(Math.sqrt(core.length)));
    if (!clients.length || !sides.length || width > 4 || width >= core.length) return;
    return { core, above: [], peers: clients.map(id => [id]), below, width, adjacent, sides };
  }
  if (groups[0].length <= 2 && heightPx > 880 && heightPx > widthPx * 1.35
    && boxes.size >= 7 && boxes.size <= 14 && connections.length <= boxes.size + 3) {
    return { width: Math.ceil(Math.sqrt(boxes.size)), core: [...boxes.keys()],
      above: [], peers: [], below: [], adjacent, fold: groups };
  }
  if (groups.length < 3 || groups.length > 6 || groups[0].length < 4 || groups[0].length > 10
    || groups[1].length > 3) return;
  const [core, ...peers] = groups;
  const front = peers.flat();
  const width = Math.max(front.length, Math.ceil(Math.sqrt(1.2 * core.length)));
  if (peers.some(group => !group.some(id => core.some(to => adjacent.get(id).has(to))))) return;
  if (core.length <= width) {
    // The outer groups would dictate the width. A group that calls back
    // into the service needs access to the client side of the row.
    if (core.length > 5 || members.length !== boxes.size) return;
    const clients = [], sinks = [];
    for (const group of peers) {
      const emits = connections.some(({ from, to }) => group.includes(from) && !group.includes(to));
      (emits ? clients : sinks).push(group);
    }
    const below = sinks.flat();
    if (!below.length || !clients.length || Math.max(below.length, clients.flat().length) > core.length) return;
    return { core, peers: clients, below, sinks, above: [], width: core.length, adjacent };
  }
  if (width > 5) return;
  const above = [], below = [];
  for (const id of boxes.keys()) {
    if (front.includes(id) || core.includes(id)) continue;
    (front.some(peer => adjacent.get(id).has(peer)) ? above : below).push(id);
  }
  if (Math.max(above.length, below.length) > width) return;
  return { above, peers, core, below, width, adjacent };
}

function side(a, b, p) {
  return (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
}

// Approximate the cost before routing. Count a blocked straight shot
// separately from a true crossing. A detour around a third box has to
// spend two extra turns even when it crosses no other connector.
export function gridCost(cells, edges, fold) {
  let result = 0;
  for (let i = 0; i < edges.length; i++) {
    const [a, b] = edges[i];
    const dx = Math.abs(a.x - b.x), dy = Math.abs(a.y - b.y);
    const distance = dx * 1.4 + dy;
    result += distance * 6 + distance ** 2 * 0.6 + (dx && dy ? 10 : 0);
    if (fold) result += (a.x > b.x ? 13 : 0) + (a.y > b.y ? 10 : 0);
    const near = 0.36 * Math.sqrt(dx * dx + dy * dy);
    for (const p of cells) {
      if (p === a || p === b || (p.x - a.x) * (p.x - b.x) > 0 || (p.y - a.y) * (p.y - b.y) > 0) continue;
      const area = Math.abs(side(a, b, p));
      if (!area) result += 47;
      else if (area <= near) result += 18;
    }
    for (let j = 0; j < i; j++) {
      const [p, q] = edges[j];
      if (side(a, b, p) * side(a, b, q) < 0 && side(p, q, a) * side(p, q, b) < 0) result += crossingCost;
    }
  }
  return result;
}

// Compare complete orders without routing every swap. Consecutive moves
// may cross a local minimum. Only expose new bests to the caller.
export function* improveGrid(bands, cost, limit = 22) {
  const swaps = bands.flatMap(row => row.flatMap((a, i) => row.slice(i + 1).map(b => [a, b])));
  function exchange(a, b) {
    [a.x, b.x] = [b.x, a.x];
    [a.y, b.y] = [b.y, a.y];
  }
  const recent = [];
  let best = Infinity;
  for (let step = 0; step < limit; step++) {
    let low = Infinity, chosen;
    for (const pair of swaps) {
      const [a, b] = pair;
      if (!a.id && !b.id) continue;
      exchange(a, b);
      const score = cost();
      exchange(a, b);
      if (score < low && (score < best || !recent.includes(pair))) {
        low = score;
        chosen = pair;
      }
    }
    if (!chosen) break;
    exchange(...chosen);
    recent.push(chosen);
    if (recent.length > 5) recent.shift();
    if (low > best + 0.001) continue;
    best = low;
    yield low;
  }
}

// Swap cells within a band, including its empty slots. Try both orientations
// and rotate the initial degree order to escape local minima. Keep client
// frames contiguous. Only the cheapest distinct grids reach the router.
function orders({ above, peers, core, below, width, adjacent, fold, sinks, sides }, connections) {
  const cells = new Map([...adjacent.keys()].map(id => [id, { id }]));
  const edges = connections.map(c => [cells.get(c.from), cells.get(c.to)]);
  const front = peers.flat();
  const runs = sinks ? [...peers, ...sinks, front, below] : fold || peers;
  const groups = runs.filter(group => group.length > 1).map(group => group.map(id => cells.get(id)));
  const all = [...cells.values()];
  const entries = sinks ? all.filter(c => !edges.some(([, to]) => to === c)) : [];
  const variants = new Map();
  const layer = list => Array.from({ length: Math.ceil(list.length / width) * width },
    (_, i) => cells.get(list[i]) ?? {});
  const bands = [layer(above), layer(front), layer(core), layer(below)];
  // Reserve the sides of the frame for the most heavily shared targets.
  // The paths inside the frame are free to approach them from either row.
  sides?.forEach((id, i) => {
    Object.assign(cells.get(id), { x: i ? width : -1, y: 2 + (bands[2].length / width - 1) / 2 });
  });
  const cost = () => {
    let penalty = 0;
    // Favor a left-hand entry, charging one crossing per displaced column.
    for (const entry of entries) penalty += crossingCost * entry.x;
    for (const group of groups) {
      if (fold) {
        const [a, b] = group;
        penalty += 32 * (Math.abs(a.x - b.x) + Math.abs(a.y - b.y) - 1);
        continue;
      }
      const xs = group.map(c => c.x);
      if (Math.max(...xs) - Math.min(...xs) >= group.length) return Infinity;
    }
    return penalty + gridCost(all, edges, fold);
  };
  const degree = cell => adjacent.get(cell.id)?.size ?? 0;
  for (let pass = 0; pass < 12; pass++) {
    for (const [index, layer] of bands.entries()) {
      const shift = index === 1 ? 0 : Math.floor(pass / 2);
      const row = index === 1 ? layer : layer.slice().sort((a, b) => degree(b) - degree(a));
      for (let i = 0; i < row.length; i++) {
        const c = row[(i + shift) % row.length];
        c.x = pass % 2 ? width - 1 - i % width : i % width;
        c.y = index + Math.floor(i / width) + (index === 3 ? bands[2].length / width - 1 : 0);
      }
    }
    for (const score of improveGrid(bands, cost)) {
      const key = all.map(c => c.x + c.y * width).join(',');
      if (!variants.has(key)) variants.set(key, { score, pos: new Map(all.map(c => [c.id, { ...c }])) });
    }
  }
  return [...variants.values()].sort((a, b) => a.score - b.score);
}

export function packGrid(boxes, positions, gapX, gapY) {
  const x = centers(boxes, new Map([...positions].map(([id, c]) => [id, c.x])), 'width', gapX);
  const y = centers(boxes, new Map([...positions].map(([id, c]) => [id, c.y])), 'height', gapY);
  return new Map([...boxes].map(([id, box]) => {
    const cell = positions.get(id);
    return [id, move(box, x.get(cell.x) - box.width / 2, y.get(cell.y) - box.height / 2)];
  }));
}

function packSharedTargets(boxes, pos, { sides, core, peers, below, adjacent }) {
  const inner = new Map([...boxes].filter(([id]) => !sides.includes(id)));
  const cells = new Map([...pos].filter(([id]) => inner.has(id)));
  const lane = 88;
  const moved = packGrid(inner, cells, 8 * READABLE_FRAME_GAP, lane);
  const cards = core.map(id => moved.get(id));
  const left = Math.min(...cards.map(b => b.x));
  const right = Math.max(...cards.map(b => b.x + b.width));
  const ys = cards.map(b => b.cy);
  const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  sides.forEach((id, i) => {
    const box = boxes.get(id);
    moved.set(id, move(box, i ? right + lane : left - lane - box.width, cy - box.height / 2));
  });
  // Peers with one common endpoint can face separate ports on that card.
  for (const row of [peers.flat(), below]) {
    if (row.length < 2) continue;
    const anchors = new Set(row.flatMap(id => [...adjacent.get(id)]));
    if (anchors.size !== 1) continue;
    const [anchor] = anchors;
    const gap = 4 * READABLE_FRAME_GAP;
    const width = row.reduce((sum, id) => sum + moved.get(id).width + gap, -gap);
    let x = moved.get(anchor).cx - width / 2;
    for (const id of row) {
      const box = moved.get(id);
      moved.set(id, move(box, x, box.y));
      x += box.width + gap;
    }
  }
  return moved;
}

// A single caller may face a side port instead of going through a title.
function reserveClientPorts(connections, moved, above, singles) {
  const reservedSides = new Map();
  for (const c of connections) {
    const a = moved.get(c.from), b = moved.get(c.to);
    if (a.cx === b.cx) continue;
    if (above.includes(c.from) && singles.has(c.to)) {
      reservedSides.set(c, { fromSide: 'bottom', toSide: a.cx < b.cx ? 'left' : 'right' });
    } else if (above.includes(c.to) && singles.has(c.from)) {
      reservedSides.set(c, { fromSide: a.cx < b.cx ? 'right' : 'left', toSide: 'bottom' });
    }
  }
  return { reservedSides };
}

export function* frameBandPlacements(scene, connections) {
  const plan = frameBands(scene, connections);
  if (!plan) return;
  const { boxes } = scene;
  const candidates = orders(plan, connections);
  const seen = new Set();
  function repeated(moved) {
    const key = [...moved.values()].map(box => box.cx + ',' + box.cy).join('|');
    if (seen.has(key)) return true;
    seen.add(key);
    return false;
  }
  if (plan.sides) {
    for (const { pos } of candidates.slice(0, 24)) {
      const moved = packSharedTargets(boxes, pos, plan);
      if (!repeated(moved)) yield { moved, sides: true };
    }
    return;
  }
  if (plan.fold || plan.sinks) {
    const split = Boolean(plan.sinks);
    const gap = split ? 8 * READABLE_FRAME_GAP : Math.min(112, Math.max(88, ...connections.map(horizontalLabelClearance)));
    for (const { pos } of candidates.slice(0, 24)) {
      yield { moved: packGrid(boxes, pos, gap, split ? gap : 84), fold: Boolean(plan.fold), split };
    }
    return;
  }
  const { peers, above, adjacent, width } = plan;
  const front = peers.flat();
  const pitch = Math.max(...[...boxes.values()].map(b => b.width)) + 5 * READABLE_FRAME_GAP;
  const gap = Math.max(...[...boxes.values()].map(b => b.height)) + 9 * READABLE_FRAME_GAP;
  const singles = new Set(peers.filter(group => group.length === 1).flat());
  for (const { pos } of candidates.slice(0, 8)) {
    for (const inset of [false, true]) {
      const moved = new Map();
      for (const [id, box] of boxes) {
        let { x, y } = pos.get(id);
        if (above.includes(id)) {
          const xs = front.filter(peer => adjacent.get(id).has(peer)).map(peer => pos.get(peer).x);
          x = (Math.min(...xs) + Math.max(...xs)) / 2;
          if (xs.length === 1 && inset) x += Math.sign((width - 1) / 2 - x) / 2;
        }
        moved.set(id, move(box, x * pitch - box.width / 2, y * gap - box.height / 2));
      }
      if (repeated(moved)) continue;
      yield { moved, routingOptions: reserveClientPorts(connections, moved, above, singles) };
    }
  }
}

// A fold is useful only if it substantially reduces scrolling and keeps
// every path clear. For a busy shared frame, require less ink as well as
// fewer crossings, even if one more route needs a third or fourth bend.
export function improvesFrameBands(proposal, baseline, crossings, { fold, split, sides }, originalHeight) {
  if (proposal.bends > baseline.bends + 2) return false;
  // A single service row can use facing ports on both sides. Reject a
  // compact grid if it needs a perimeter route or leaves a busy junction.
  if (split && (crossings > 2 || proposal.budget.maxBends > 2 || proposal.bends > baseline.bends)) return false;
  // Spend extra width only for a clear, shorter drawing with no long detours.
  if (sides && proposal.area > baseline.area) {
    return baseline.crossings.length >= 4 && crossings === 0 && proposal.budget.maxBends <= 2
      && proposal.bends < baseline.bends && proposal.spans.length <= baseline.spans.length * 0.8
      && proposal.next.viewBox[1] <= originalHeight && proposal.area <= baseline.area * 1.25;
  }
  if (fold) {
    return crossings === 0 && proposal.budget.maxBends <= 2
      && proposal.next.viewBox[1] <= originalHeight * 0.75
      && proposal.area <= baseline.area * 1.25 && proposal.spans.length <= baseline.spans.length * 1.1
      && proposal.spans.longest <= 0.45;
  }
  return baseline.crossings.length >= 4 && crossings <= Math.ceil(baseline.crossings.length / 3)
    && proposal.spans.length <= baseline.spans.length * 0.8 && proposal.area <= baseline.area
    && proposal.budget.maxBends <= Math.max(4, baseline.budget.maxBends)
    && proposal.budget.routesOverSuggestedStretch <= baseline.budget.routesOverSuggestedStretch
    && proposal.budget.routesOverSuggestedBends <= baseline.budget.routesOverSuggestedBends + 1;
}
