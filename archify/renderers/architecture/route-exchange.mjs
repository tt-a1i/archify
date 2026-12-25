// All segments and caption boxes use the same bounds, including zero-width
// verticals and zero-height horizontals.
export function near(a, b, gap) {
  return a.left < b.right + gap && a.right + gap > b.left && a.top < b.bottom + gap && a.bottom + gap > b.top;
}

export const crossingCost = 130;
export const bendCost = 12;

function crowdsCaption(segment, slot) {
  return near(segment, slot, segment.vertical ? slot.verticalTrackGap : 6);
}

function interference(route, other) {
  // The widest exclusion is between two arrowheads. A caption can
  // extend beyond the surrounding route, so check it independently.
  const { slot } = other;
  if (!near(route.bounds, other.bounds, 13) && (!slot || !near(route.bounds, slot, slot.verticalTrackGap))) return 0;
  let cost = 0;
  for (const a of route.segments) {
    if (slot && crowdsCaption(a, slot)) return Infinity;
    // The bounds enclose every segment, so a segment clear of them is clear of each one.
    if (!near(a, other.bounds, 13)) continue;
    for (const b of other.segments) {
      if (a.vertical === b.vertical) {
        if (near(a, b, a.tip && b.tip ? 13 : 9)) return Infinity;
        continue;
      }
      if (!near(a, b, 9)) continue;
      // Cross only on straight sections, away from ports and elbows.
      const x = a.vertical ? a : b, y = a.vertical ? b : a;
      if (x.left - y.left < 10 || y.right - x.left < 10 || y.top - x.top < 10 || x.bottom - y.top < 10) return Infinity;
      cost += crossingCost;
    }
  }
  return cost;
}

// A caption slot belongs to one path, so it also identifies that path's segments.
// Interference is zero, Infinity, or a whole number of crossings, so 32-bit floats hold it exactly.
function interferenceLookup(edge, peers) {
  const rows = peers.map(({ choice: { slot, segments } }) => {
    const key = slot ?? segments;
    let row = edge.interferenceRows.get(key);
    if (!row) edge.interferenceRows.set(key, row = new Float32Array(edge.routes.length).fill(NaN));
    return row;
  });
  return (routeIndex, peerIndex) => {
    const row = rows[peerIndex];
    if (Number.isNaN(row[routeIndex])) row[routeIndex] = interference(edge.routes[routeIndex], peers[peerIndex].choice);
    return row[routeIndex];
  };
}

function blocked(slot, other) {
  return (other.slot && near(slot, other.slot, 6))
    || (near(slot, other.bounds, slot.verticalTrackGap) && other.segments.some(s => crowdsCaption(s, slot)));
}

// Keep the cheapest placement for each set of displaced neighbors. During
// initial assignment prefer a free path. During an exchange the caller
// can price the actual replacement for the displaced path.
function replacements(edge, plan, fixed, limit, exchange = false) {
  const alternatives = new Map();
  const peers = plan.filter(p => p !== edge && p.choice);
  const interferenceAt = interferenceLookup(edge, peers);
  const penalty = exchange ? 0 : 1000;
  let best = Infinity;
  route: for (let i = 0; i < edge.routes.length; i++) {
    const r = edge.routes[i];
    if (r.cost >= best) break;
    let cost = r.cost;
    const lost = [];
    for (let j = 0; j < peers.length; j++) {
      const peer = peers[j];
      const value = interferenceAt(i, j);
      if (!Number.isFinite(value)) {
        if (lost.length >= limit || fixed.has(peer)) continue route;
        lost.push(peer);
        cost += penalty;
      } else cost += value;
      if (cost >= best) continue route;
    }
    slots: for (const slot of r.slots) {
      let score = cost + (slot?.cost ?? 0);
      if (score >= best) break;
      let clashes = lost;
      if (slot) for (const peer of peers) {
        if (!blocked(slot, peer.choice) || lost.includes(peer)) continue;
        if (clashes.length >= limit || fixed.has(peer)) continue slots;
        if (clashes === lost) clashes = [...lost];
        clashes.push(peer);
        score += penalty;
        if (score >= best) continue slots;
      }
      const key = clashes.map(e => e.index).join('-');
      if (score < (alternatives.get(key)?.score ?? Infinity)) {
        alternatives.set(key, { choice: { ...r, slot }, score, clashes });
        if (!clashes.length) best = score;
      }
    }
  }
  if (!exchange && alternatives.has('')) return [alternatives.get('')];
  return [...alternatives.values()].sort((a, b) => a.score - b.score);
}

function price(route, peers) {
  let cost = route.cost + (route.slot?.cost ?? 0);
  for (const p of peers) {
    cost += interference(route, p.choice);
    if (cost === Infinity) break;
  }
  return cost;
}

function options(edge, peers, ceiling) {
  const result = [];
  const interferenceAt = interferenceLookup(edge, peers);
  for (let i = 0; i < edge.routes.length; i++) {
    const route = edge.routes[i];
    if (route.cost >= ceiling) break;
    let cost = route.cost;
    for (let j = 0; j < peers.length; j++) {
      cost += interferenceAt(i, j);
      if (cost >= ceiling) break;
    }
    if (cost >= ceiling) continue;
    let count = 0;
    for (const slot of route.slots) {
      const score = cost + (slot?.cost ?? 0);
      if (score >= ceiling) break;
      if (slot && peers.some(p => blocked(slot, p.choice))) continue;
      result.push({ ...route, slot, score });
      if (++count >= 2) break;
    }
    if (result.length >= 96) break;
  }
  return result.sort((a, b) => a.score - b.score).slice(0, 48);
}

// One path cannot exchange ports with a neighbor without first colliding
// with it. Compare the two paths together against all other fixed peers.
function untangle(plan) {
  for (let pass = 0; pass < 2; pass++) {
    let changed = false;
    for (let i = 0; i < plan.length; i++) for (let j = 0; j < i; j++) {
      const a = plan[i], b = plan[j];
      const cross = interference(a.choice, b.choice);
      if (!cross) continue;
      const peers = plan.filter(p => p !== a && p !== b);
      let best = price(a.choice, peers) + price(b.choice, peers) + cross;
      const left = options(a, peers, best - b.routes[0].cost);
      const right = options(b, peers, best - a.routes[0].cost);
      for (const x of left) {
        if (!right.length || x.score + right[0].score >= best) break;
        for (const y of right) {
          if (x.score + y.score >= best) break;
          const score = x.score + y.score + interference(x, y);
          if (score >= best || (x.slot && blocked(x.slot, y))) continue;
          a.choice = x;
          b.choice = y;
          best = score;
          changed = true;
        }
      }
    }
    if (!changed) break;
  }
}

// Another path can occupy the only port that avoids a crossing or an
// excursion outside a frame. Include the detour in the cost of staying put.
function shiftNeighbor(edge, plan, fixed) {
  const previous = edge.choice;
  const peers = plan.filter(p => p !== edge);
  const current = price(previous, peers);
  // A diagonal can push a direct link to the corners or force a reply
  // onto a detour. Try trading ports even without a crossing.
  const threshold = previous.points.length === 2 || edge.paired ? bendCost : crossingCost;
  if (current < edge.routes[0].cost + threshold) return;
  for (const { choice, clashes: [peer] } of replacements(edge, plan, fixed, 1, true).slice(0, 5)) {
    if (!peer) continue;
    const rest = peers.filter(p => p !== peer);
    const before = current + price(peer.choice, rest);
    const base = price(choice, rest);
    if (base + peer.routes[0].cost >= before) continue;
    edge.choice = choice;
    const next = replacements(peer, plan, fixed, 0)[0];
    if (next && base + next.score < before) {
      peer.choice = next.choice;
      return;
    }
    edge.choice = previous;
  }
}

export function assignRoutes(plan, neighbors) {
  // Route the most constrained hub connections first. Bound the *total*
  // number of retries, including every branch of a failed port exchange.
  const rank = p => Math.cbrt(p.routes.length) / (neighbors.get(p.edge.from).length * neighbors.get(p.edge.to).length);
  plan.sort((a, b) => rank(a) - rank(b) || (b.edge.variant === 'emphasis') - (a.edge.variant === 'emphasis'));
  plan.forEach((edge, i) => {
    edge.index = i;
    edge.interferenceRows = new Map();
  });
  let budget = Math.min(240, plan.length * 10);
  const fixed = new Set();
  function assign(edge, depth) {
    const limit = depth < 2 ? 2 : depth < 5 ? 1 : 0;
    const list = replacements(edge, plan, fixed, limit);
    if (!list.length) return false;
    if (!list[0].clashes.length) {
      edge.choice = list[0].choice;
      return true;
    }
    const previous = plan.map(e => e.choice);
    for (const { choice, clashes } of list.slice(0, depth > 1 ? 3 : 7)) {
      if (budget <= 0) break;
      budget--;
      edge.choice = choice;
      fixed.add(edge);
      for (const p of clashes) p.choice = null;
      const success = clashes.every(p => assign(p, depth + 1));
      fixed.delete(edge);
      if (success) return true;
      plan.forEach((e, i) => { e.choice = previous[i]; });
    }
    return false;
  }
  if (!plan.every(edge => assign(edge, 0))) return false;
  // Revisit earlier decisions once their neighbors have been assigned.
  for (let pass = 0; pass < 3; pass++) {
    // Untangle and shift once right after initial placement so a constrained
    // hub edge resolves a crossing by nudging a peer instead of pushing an
    // earlier direct edge onto a detour during pass 0.
    if (pass === 0 || pass === 2) {
      untangle(plan);
      for (const edge of plan) shiftNeighbor(edge, plan, fixed);
    }
    for (const edge of plan.reverse()) edge.choice = replacements(edge, plan, fixed, 0)[0].choice;
  }
  return true;
}
