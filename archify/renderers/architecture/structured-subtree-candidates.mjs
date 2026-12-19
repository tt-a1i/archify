import { rectsOverlap } from '../shared/geometry.mjs';
import { boundaryInsets } from './automatic-placement.mjs';
import { horizontalLabelClearance, MIN_PARALLEL_DEPARTURE } from './routing.mjs';

const subtreeBoundsTolerance = 0.0001;
const subtreeHorizontalSlack = 48.0001;
const upperPocketMinimumTop = 200;
const compactSpokeColumnGap = 112;
const interleavedColumnGap = 116;

export function move(box, x, y) {
  return { ...box, x, y, cx: x + box.width / 2, cy: y + box.height / 2 };
}

function routeAdjacency(boxes, routes) {
  const neighbors = new Map([...boxes.keys()].map(id => [id, new Set()]));
  const outgoing = new Map([...boxes.keys()].map(id => [id, new Set()]));
  for (const { relation: { from, to } } of routes) {
    if (from === to) continue;
    neighbors.get(from).add(to);
    neighbors.get(to).add(from);
    outgoing.get(from).add(to);
  }
  return { neighbors, outgoing };
}

// Several members use a common service outside their frame. Face them
// toward it, with any private continuation directly behind its owner.
// A connection from beyond the service needs the outside lane so it can
// reach its branch without cutting across the other service connections.
export function* sharedFrameFanCandidates({ boxes, routes, titles }, pairs) {
  const { neighbors, outgoing } = routeAdjacency(boxes, routes);
  const cards = [...boxes.values()];
  const peers = card => [...neighbors.get(card.id)].map(id => boxes.get(id));
  const crossed = new Set(pairs.flat());
  const framed = new Set(titles.boundaries.flatMap(frame => frame.wraps));
  for (const frame of titles.boundaries) {
    const members = cards.filter(card => frame.wraps.includes(card.id));
    if (members.length < 3 || members.length !== frame.wraps.length) continue;
    for (const hub of cards) {
      const hubAbove = hub.y + hub.height <= frame.y;
      if (!hubAbove && hub.y < frame.y + frame.height) continue;
      const front = members.filter(card => neighbors.get(hub.id).has(card.id));
      if (front.length < 3) continue;
      const back = members.filter(card => !front.includes(card));
      const attached = back.map(card => peers(card).filter(peer => front.includes(peer)));
      if (attached.some(row => row.length !== 1)) continue;
      const beyond = peer => hubAbove ? peer.cy < hub.y : peer.cy > hub.y + hub.height;
      const outside = card => peers(card).find(beyond);
      // Use the order of the other incoming lanes. A bypass near the hub's
      // center can still be the leftmost entry into the group.
      const entries = peers(hub).filter(beyond).map(card => card.cx);
      const split = entries.length < 2 ? hub.cx : (Math.min(...entries) + Math.max(...entries)) / 2;
      const lane = card => {
        const peer = outside(card);
        return peer ? (peer.cx < split ? -1 : 1) : 0;
      };
      // No branch can move outside the others if all follow the same lane.
      if (new Set(front.map(lane)).size < 2) continue;
      if (![...crossed].some(({ from, to }) => front.some(card => {
        const peer = outside(card);
        return peer && ((card.id === from && peer.id === to) || (card.id === to && peer.id === from));
      }))) continue;
      const ends = cards.filter(card => !framed.has(card.id) && neighbors.get(card.id).size === 1
        && members.includes(peers(card)[0]) && !outgoing.get(card.id).size);
      // A local move can leave one terminal stranded on the service side.
      // Only return it to the opposite side if a terminal row already exists.
      const terminalRow = ends.filter(card => hubAbove ? card.y >= frame.y + frame.height : card.y + card.height <= frame.y);
      if (ends.length && !terminalRow.length) continue;
      const gap = 56;
      const width = front.reduce((sum, card) => sum + card.width, 0) + gap * (front.length - 1);
      const top = Math.min(...members.map(card => card.y));
      const bottom = Math.max(...members.map(card => card.y + card.height));
      const y = (card, first) => first === hubAbove ? top : bottom - card.height;
      for (const seed of [front, [...front].reverse()]) {
        const moved = new Map(boxes);
        let x = Math.max(Math.min(...members.map(card => card.x)), frame.x + (frame.width - width) / 2);
        for (const card of seed.sort((a, b) => lane(a) - lane(b))) {
          moved.set(card.id, move(card, x, y(card, true)));
          x += card.width + gap;
        }
        for (const [i, card] of back.entries()) {
          const parent = moved.get(attached[i][0].id);
          moved.set(card.id, move(card, parent.cx - card.width / 2, y(card, false)));
        }
        const ownerX = card => moved.get(peers(card)[0].id).cx;
        let right = -Infinity;
        for (const card of ends.sort((a, b) => ownerX(a) - ownerX(b))) {
          const left = Math.max(right + 40, ownerX(card) - card.width / 2);
          const row = terminalRow.includes(card) ? card : terminalRow[0];
          moved.set(card.id, move(card, left, row.cy - card.height / 2));
          right = left + card.width;
        }
        yield moved;
      }
    }
  }
}

// Removing the hub must leave disjoint paths. Walk through the frame edge
// before ranking them so an exclusive external successor counts too.
function spineBranches({ boxes, routes, titles }) {
  if (titles.boundaries.length > 1 || routes.some(({ relation }) => relation.from === relation.to)) return;
  const { neighbors, outgoing } = routeAdjacency(boxes, routes);
  const members = new Set(titles.boundaries[0]?.wraps ?? boxes.keys());
  const hub = [...boxes.keys()].find(id => members.has(id) && outgoing.get(id).size >= 4);
  if (!hub) return;

  const seen = new Set([hub]);
  const branches = [];
  for (const first of neighbors.get(hub)) {
    const incoming = !outgoing.get(hub).has(first);
    const reciprocal = !incoming && outgoing.get(first).has(hub);
    const ids = [];
    let previous = hub;
    let current = first;
    while (current !== undefined) {
      if (seen.has(current) || neighbors.get(current).size > 2) return;
      if (incoming ? !outgoing.get(current).has(previous) : !outgoing.get(previous).has(current)) return;
      seen.add(current);
      ids.push(current);
      const next = [...neighbors.get(current)].find(id => id !== previous);
      if (!members.has(current) && next !== undefined) return;
      previous = current;
      current = next;
    }
    const depth = ids.length;
    const external = members.has(ids.at(-1)) ? undefined : ids.pop();
    if (!ids.length) return;
    branches.push({ ids, incoming, reciprocal, depth, external });
  }
  if (seen.size !== boxes.size) return;
  const entries = branches.filter(branch => branch.incoming);
  const forward = branches.filter(branch => !branch.incoming && !branch.reciprocal);
  if (entries.length !== 1 || !forward.length) return;
  const [entry] = entries;
  const tail = forward.reduce((best, branch) => branch.depth > best.depth ? branch : best);
  const leaves = forward.filter(branch => branch !== tail);
  const returns = branches.filter(branch => branch.reciprocal);
  if ([...leaves, ...returns].some(branch => branch.ids.length > 2)) return;
  return { hub, entry, tail, leaves, returns };
}

// A connected pair needs room for departures from both ends and its label.
// Unconnected neighbors in a fan only need one lane between their cards.
const spineLaneGap = 2 * MIN_PARALLEL_DEPARTURE;

function spineRowGaps(boxes, routes) {
  const gaps = new Map([...boxes.keys()].map(id => [id, new Map()]));
  for (const { relation } of routes) {
    const { from, to } = relation;
    const gap = Math.max(gaps.get(from).get(to) ?? spineLaneGap, horizontalLabelClearance(relation));
    gaps.get(from).set(to, gap);
    gaps.get(to).set(from, gap);
  }
  return gaps;
}

// Center the spine on its hub and each fan on the span of its cards.
function spineRow(ids, boxes, gaps, pivot) {
  let width = 0;
  let pivotX;
  const cards = ids.map((id, index) => {
    const box = boxes.get(id);
    if (index) width += gaps.get(ids[index - 1]).get(id) ?? MIN_PARALLEL_DEPARTURE;
    const x = width;
    if (id === pivot) pivotX = x + box.width / 2;
    width += box.width;
    return { box, x };
  });
  const center = pivotX ?? width / 2;
  return {
    height: Math.max(...cards.map(({ box }) => box.height)),
    cards: cards.map(({ box, x }) => ({ box, x: x - center })),
  };
}

export function* spineFanOutCandidates(scene) {
  const branches = spineBranches(scene);
  if (!branches) return;
  const { hub, entry, tail, leaves, returns } = branches;
  const { boxes, routes, titles } = scene;
  const gaps = spineRowGaps(boxes, routes);
  const insets = titles.boundaries[0] ? boundaryInsets(titles.boundaries[0].pad, true) : null;
  const spine = spineRow([...entry.ids].reverse().concat(hub, tail.ids), boxes, gaps, hub);
  const positions = new Map();
  const externals = new Map();
  function placeRow(row, cy) {
    for (const { box, x } of row.cards) positions.set(box.id, { x, cy });
  }
  placeRow(spine, 0);

  for (const [group, end, sign] of [[leaves, tail, 1], [returns, entry, -1]]) {
    let extent = spine.height / 2;
    if (group.length) {
      // Extend short chains away from the center so their heads face the hub.
      const ids = group.flatMap(({ ids }, i) => i < group.length / 2 ? [...ids].reverse() : ids);
      const row = spineRow(ids, boxes, gaps);
      placeRow(row, sign * (extent + spineLaneGap + row.height / 2));
      extent += spineLaneGap + row.height;
    }
    for (const { ids, external } of [end, ...group]) {
      if (!external) continue;
      const anchor = boxes.get(ids.at(-1));
      const box = boxes.get(external);
      const x = positions.get(anchor.id).x + (anchor.width - box.width) / 2;
      externals.set(external, { x, sign, extent });
    }
  }

  // Reflect around the spine before the common margin and frame refit.
  for (const side of [1, -1]) {
    const moved = new Map();
    for (const [id, box] of boxes) {
      const ext = externals.get(id);
      if (ext) {
        const finalSign = side * ext.sign;
        const inset = insets ? (finalSign < 0 ? insets.top : insets.bottom) : 0;
        const gap = Math.max(spineLaneGap, inset + MIN_PARALLEL_DEPARTURE);
        const cy = finalSign * (ext.extent + gap + box.height / 2);
        moved.set(id, move(box, ext.x, cy - box.height / 2));
      } else {
        const { x, cy } = positions.get(id);
        moved.set(id, move(box, x, side * cy - box.height / 2));
      }
    }
    yield { boxes: moved };
  }
}

export function* pendantSubtreeCandidates({ boxes, routes, titles }) {
  const { neighbors, outgoing } = routeAdjacency(boxes, routes);
  const frames = titles.boundaries;
  const scopeOf = id => frames.map(frame => Number(frame.wraps.includes(id))).join('');
  const contentRight = Math.max(...[...boxes.values()].map(box => box.x + box.width));
  const contentBottom = Math.max(...[...boxes.values()].map(box => box.y + box.height));
  const seenBridges = new Set();
  const seenMoves = new Set();

  for (const { relation: { from: anchorId, to: rootId } } of routes) {
    if (anchorId === rootId) continue;
    const bridgeKey = `${anchorId}->${rootId}`;
    if (seenBridges.has(bridgeKey)) continue;
    seenBridges.add(bridgeKey);

    const subtree = new Set([rootId]);
    const queue = [rootId];
    let isBridge = true;
    for (const current of queue) {
      for (const next of neighbors.get(current)) {
        if ((current === rootId && next === anchorId) || (current === anchorId && next === rootId)) continue;
        if (next === anchorId) {
          isBridge = false;
          break;
        }
        if (!subtree.has(next)) {
          subtree.add(next);
          queue.push(next);
        }
      }
      if (!isBridge || subtree.size > 6) break;
    }
    const fanOutChildren = [...outgoing.get(rootId)].filter(id => subtree.has(id)).length;
    if (!isBridge || subtree.size < 3 || subtree.size > 6 || subtree.size > boxes.size - 2
        || fanOutChildren < 2 || frames.length) continue;
    const rootScope = scopeOf(rootId);
    const inner = [...subtree].map(id => boxes.get(id));
    if (inner.some(box => box.pos || scopeOf(box.id) !== rootScope)) continue;

    const anchor = boxes.get(anchorId);
    const root = boxes.get(rootId);
    if (Math.abs(root.cx - anchor.cx) < 48 || Math.abs(root.cy - anchor.cy) < 48) continue;

    const links = routes.filter(({ relation: r }) =>
      (r.from === anchorId && r.to === rootId) || (r.from === rootId && r.to === anchorId));
    const others = [...boxes.values()].filter(box => !subtree.has(box.id));
    const minBridgeGapX = Math.max(72, ...links.map(({ relation }) => horizontalLabelClearance(relation)));
    const gap = 28;

    const subTop = Math.min(...inner.map(member => member.y));
    const subBottom = Math.max(...inner.map(member => member.y + member.height));
    const subHeight = subBottom - subTop;
    const side = Math.sign(root.cx - anchor.cx) || 1;
    const sideBlockers = others.filter(other => side > 0
      ? other.x + other.width > anchor.x + anchor.width + 24
      : other.x < anchor.x - 24);
    const firstSideBlockerTop = sideBlockers.length ? Math.min(...sideBlockers.map(other => other.y)) : Infinity;
    const upperPocketRootCy = subTop > upperPocketMinimumTop && firstSideBlockerTop - 36 - subHeight >= 40
      ? root.cy + (firstSideBlockerTop - 36 - subBottom)
      : null;

    const shifts = [];
    for (const targetCy of [
      anchor.cy,
      ...(upperPocketRootCy !== null ? [upperPocketRootCy] : []),
      ...(root.cy > anchor.cy + 80 ? [anchor.cy - anchor.height - 68, anchor.cy - 96] : []),
    ]) {
      const dy = targetCy - root.cy;
      const dxCandidates = new Set([0]);
      if (side > 0) {
        const minRootX = targetCy === anchor.cy ? anchor.x + anchor.width + minBridgeGapX : anchor.x + anchor.width + 72;
        let minShiftForOthers = -Infinity;
        for (const member of inner) {
          const top = member.y + dy;
          const bottom = top + member.height;
          for (const other of others) {
            if (other.y + other.height + gap <= top || bottom + gap <= other.y) continue;
            if (other.cx <= member.cx + 80) {
              minShiftForOthers = Math.max(minShiftForOthers, other.x + other.width + 44 - member.x);
            }
          }
        }
        const pulledDx = Math.max(minRootX - root.x, minShiftForOthers);
        if (Number.isFinite(pulledDx)) dxCandidates.add(pulledDx);
        if (minShiftForOthers > 0) dxCandidates.add(minShiftForOthers);
      } else {
        const maxRootX = targetCy === anchor.cy ? anchor.x - root.width - minBridgeGapX : anchor.x - root.width - 72;
        let maxShiftForOthers = Infinity;
        for (const member of inner) {
          const top = member.y + dy;
          const bottom = top + member.height;
          for (const other of others) {
            if (other.y + other.height + gap <= top || bottom + gap <= other.y) continue;
            if (other.cx >= member.cx - 80) {
              maxShiftForOthers = Math.min(maxShiftForOthers, other.x - 44 - member.width - member.x);
            }
          }
        }
        const pulledDx = Math.min(maxRootX - root.x, maxShiftForOthers);
        if (Number.isFinite(pulledDx)) dxCandidates.add(pulledDx);
        if (maxShiftForOthers < 0) dxCandidates.add(maxShiftForOthers);
      }
      for (const dx of dxCandidates) shifts.push([dx, dy]);
    }
    {
      const dx = anchor.cx - root.cx;
      shifts.push([dx, 0]);
      const vSide = Math.sign(root.cy - anchor.cy) || 1;
      const targetRootY = vSide > 0 ? anchor.y + anchor.height + 72 : anchor.y - root.height - 72;
      shifts.push([dx, targetRootY - root.y]);
    }

    for (const [dx, dy] of shifts) {
      if (Math.abs(dx) + Math.abs(dy) < 48) continue;
      const changed = inner.map(member => move(member, member.x + dx, member.y + dy));
      if (changed.some((member, index) => member.x < 40 || member.y < 40
          || member.x + member.width > contentRight + subtreeHorizontalSlack
          || member.y + member.height > contentBottom + subtreeBoundsTolerance
          || others.some(other => rectsOverlap(other, member, gap))
          || frames.some(frame => !frame.wraps.includes(member.id) && rectsOverlap(frame, member, 12)
            && !rectsOverlap(frame, inner[index], 12)))) continue;
      const key = JSON.stringify(changed.map(({ id, x, y }) => [id, Math.round(x), Math.round(y)]));
      if (seenMoves.has(key)) continue;
      seenMoves.add(key);
      const moved = new Map(boxes);
      for (const member of changed) moved.set(member.id, member);
      yield { boxes: moved };
    }
  }
}

// Planar embedding for unframed cyclic graphs built around two hubs sharing
// three spokes (K_{2,3}) with optional degree-1/2 satellites between spokes.
export function* dualHubBipartiteCandidates({ boxes, routes, titles }) {
  if (titles.boundaries.length || boxes.size < 5 || boxes.size > 10) return;
  const ids = [...boxes.keys()];
  const adj = new Map(ids.map((id) => [id, new Set()]));
  const netOut = new Map(ids.map((id) => [id, 0]));
  for (const { relation: { from, to } } of routes) {
    if (!adj.has(from) || !adj.has(to) || from === to) continue;
    adj.get(from).add(to);
    adj.get(to).add(from);
    netOut.set(from, netOut.get(from) + 1);
    netOut.set(to, netOut.get(to) - 1);
  }

  for (let i = 0; i < ids.length; i += 1) {
    for (let j = i + 1; j < ids.length; j += 1) {
      const a = ids[i];
      const b = ids[j];
      if (adj.get(a).has(b)) continue;
      const common = [...adj.get(a)].filter((id) => id !== b && adj.get(b).has(id));
      if (common.length !== 3) continue;
      if (common.some((u) => common.some((v) => u !== v && adj.get(u).has(v)))) continue;
      const others = ids.filter((id) => id !== a && id !== b && !common.includes(id));
      if (others.some((id) => {
        const deg = adj.get(id).size;
        return deg < 1 || deg > 2 || ![...adj.get(id)].every((n) => common.includes(n));
      })) continue;

      const sortedCommon = [...common].sort((u, v) => boxes.get(u).cy - boxes.get(v).cy);
      const perms = [
        [sortedCommon[0], sortedCommon[1], sortedCommon[2]],
        [sortedCommon[0], sortedCommon[2], sortedCommon[1]],
        [sortedCommon[1], sortedCommon[0], sortedCommon[2]],
        [sortedCommon[1], sortedCommon[2], sortedCommon[0]],
        [sortedCommon[2], sortedCommon[0], sortedCommon[1]],
        [sortedCommon[2], sortedCommon[1], sortedCommon[0]],
      ];
      const order = perms.find(([s0, s1, s2]) => {
        let pair01 = 0;
        let pair12 = 0;
        for (const sat of others) {
          const ns = adj.get(sat);
          if (ns.size === 2) {
            if (ns.has(s0) && ns.has(s1)) pair01 += 1;
            else if (ns.has(s1) && ns.has(s2)) pair12 += 1;
            else return false;
          }
        }
        return pair01 <= 1 && pair12 <= 1;
      });
      if (!order) continue;

      const [s0, s1, s2] = order;
      const sat01 = others.find((id) => adj.get(id).size === 2 && adj.get(id).has(s0) && adj.get(id).has(s1));
      const sat12 = others.find((id) => adj.get(id).size === 2 && adj.get(id).has(s1) && adj.get(id).has(s2));
      const deg1 = others.filter((id) => adj.get(id).size === 1);
      const [leftHub, rightHub] = netOut.get(b) <= netOut.get(a) ? [a, b] : [b, a];

      // Candidate 1: Compact 3-row spine with degree-2 satellites nestled in a sub-column.
      if ((sat01 || sat12) && deg1.length === 0) {
        const leftBox = boxes.get(leftHub);
        const rightBox = boxes.get(rightHub);
        const spokeBoxes = [s0, s1, s2].map((id) => boxes.get(id));
        const satBoxes = [sat01, sat12].filter(Boolean).map((id) => boxes.get(id));
        const spokeW = Math.max(...spokeBoxes.map((box) => box.width));
        const satW = Math.max(...satBoxes.map((box) => box.width));
        const maxSatH = Math.max(...satBoxes.map((box) => box.height));
        const rowGap = Math.max(76, maxSatH + 14);
        const col0X = 48;
        const col1Center = col0X + leftBox.width + compactSpokeColumnGap + spokeW / 2;
        const col2Center = col1Center + spokeW / 2 + 96 + satW / 2;
        const col3X = col2Center + satW / 2 + 96;

        const y0 = 48;
        const y1 = y0 + spokeBoxes[0].height + rowGap;
        const y2 = y1 + spokeBoxes[1].height + rowGap;
        const moved = new Map(boxes);
        moved.set(s0, move(spokeBoxes[0], col1Center - spokeBoxes[0].width / 2, y0));
        moved.set(s1, move(spokeBoxes[1], col1Center - spokeBoxes[1].width / 2, y1));
        moved.set(s2, move(spokeBoxes[2], col1Center - spokeBoxes[2].width / 2, y2));
        const c0 = moved.get(s0).cy;
        const c1 = moved.get(s1).cy;
        const c2 = moved.get(s2).cy;
        moved.set(leftHub, move(leftBox, col0X, c1 - leftBox.height / 2));
        moved.set(rightHub, move(rightBox, col3X, c1 - rightBox.height / 2));
        if (sat01) {
          const sb = boxes.get(sat01);
          moved.set(sat01, move(sb, col2Center - sb.width / 2, (c0 + c1) / 2 - sb.height / 2));
        }
        if (sat12) {
          const sb = boxes.get(sat12);
          moved.set(sat12, move(sb, col2Center - sb.width / 2, (c1 + c2) / 2 - sb.height / 2));
        }
        yield { boxes: moved };
      }

      // Candidate 2: 3-column interleaved chain (leftHub | spokes + satellites | rightHub).
      {
        const topDeg1 = deg1.filter((id) => adj.get(id).has(s0));
        const midDeg1 = deg1.filter((id) => adj.get(id).has(s1));
        const botDeg1 = deg1.filter((id) => adj.get(id).has(s2));
        const chain = [
          ...topDeg1,
          s0,
          ...(sat01 ? [sat01] : []),
          ...midDeg1,
          s1,
          ...(sat12 ? [sat12] : []),
          s2,
          ...botDeg1,
        ];
        const leftBox = boxes.get(leftHub);
        const rightBox = boxes.get(rightHub);
        const chainBoxes = chain.map((id) => boxes.get(id));
        const midW = Math.max(...chainBoxes.map((box) => box.width));
        const col0X = 48;
        const midCenter = col0X + leftBox.width + interleavedColumnGap + midW / 2;
        const col2X = midCenter + midW / 2 + interleavedColumnGap;
        const moved = new Map(boxes);
        let cursorY = 48;
        for (const box of chainBoxes) {
          moved.set(box.id, move(box, midCenter - box.width / 2, cursorY));
          cursorY += box.height + 54;
        }
        const midCy = (48 + cursorY - 54) / 2;
        moved.set(leftHub, move(leftBox, col0X, midCy - leftBox.height / 2));
        moved.set(rightHub, move(rightBox, col2X, midCy - rightBox.height / 2));
        yield { boxes: moved };
      }
      return;
    }
  }
}

