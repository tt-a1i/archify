import { horizontalLabelClearance } from './routing.mjs';

const attachmentGap = 40;

// Fold a trailing group beside its frame. Only unambiguous exits choose
// the side. A shared sink can follow its peer without pulling it across
// the frame toward a second source.
export function peripheralFramePlacement({ boxes, routes, titles, viewBox }, layout) {
  if (viewBox[0] >= viewBox[1] || !titles.boundaries.length) return;
  // Nested frames travel together. Never treat a sibling frame as loose cards.
  const members = new Set(titles.boundaries.flatMap(frame => frame.wraps));
  const frame = titles.boundaries.find(item => item.wraps.length === members.size);
  if (!frame || frame.wraps.some(id => !boxes.has(id))) return;
  const outside = [...boxes.values()].filter(box => !members.has(box.id));
  const below = new Map(outside.filter(box => box.y >= frame.y + frame.height)
    .map(box => [box.id, { box, targets: [], neighbors: [] }]));
  if (!below.size) return;

  let gap = layout.margin;
  function attach(id, peer, relation) {
    const entry = below.get(id);
    if (!entry) return;
    if (below.has(peer)) entry.neighbors.push(below.get(peer));
    if (members.has(peer)) {
      entry.targets.push(boxes.get(peer));
      gap = Math.max(gap, horizontalLabelClearance(relation));
    }
  }
  for (const { relation } of routes) {
    attach(relation.from, relation.to, relation);
    attach(relation.to, relation.from, relation);
  }

  const middle = frame.x + frame.width / 2;
  const exits = [];
  let side;
  for (const entry of below.values()) {
    const { targets } = entry;
    if (!targets.length) continue;
    const direction = targets.every(box => box.x + box.width <= middle) ? -1
      : targets.every(box => box.x >= middle) ? 1 : 0;
    if (!direction) continue;
    if (side && side !== direction) return;
    side = direction;
    exits.push({ entry, cy: Math.min(...targets.map(box => box.cy)) });
  }
  if (!exits.length) return;
  exits.sort((a, b) => a.cy - b.cy);
  // Walk from the frame outward. Leave unrelated cards in their own layout.
  const stack = new Set(exits.map(exit => exit.entry));
  for (const entry of stack) {
    for (const peer of entry.neighbors) stack.add(peer);
  }
  if (stack.size !== below.size) return;

  const moved = new Map(boxes);
  const width = Math.max(...Array.from(stack, ({ box }) => box.width));
  const cx = middle + side * (frame.width / 2 + gap + width / 2);
  const bottom = Math.max(...frame.wraps.map(id => boxes.get(id).cy));
  let cy = exits[0].cy;
  const pitch = (bottom - cy) / Math.max(1, stack.size - 1);
  for (const { box } of stack) {
    moved.set(box.id, { ...box, cx, cy, x: cx - box.width / 2, y: cy - box.height / 2 });
    cy += pitch;
  }

  const above = outside.filter(box => box.y + box.height <= frame.y);
  if (!above.length) return moved;
  const titleSpace = layout.boundaryLabelFrameInset + frame.title.height + layout.boundaryLabelClearance;
  const topGap = Math.max(frame.memberTop - frame.y, titleSpace);
  const shift = frame.y - topGap - Math.max(...above.map(box => box.y + box.height));
  if (shift > 0) {
    for (const box of above) moved.set(box.id, { ...box, y: box.y + shift, cy: box.cy + shift });
  }
  return moved;
}

// A pair of frame members can reach a stack of common targets from opposite
// sides. Split the targets across the frame so each stack needs fewer lanes.
export function* sharedFrameTargetPlacements({ boxes, routes, titles }, crossings) {
  const relations = routes.map(({ relation }) => relation);
  const crossed = new Set(crossings.flat());
  const framed = new Set(titles.boundaries.flatMap(frame => frame.wraps));
  for (const frame of titles.boundaries) {
    if (frame.wraps.length !== 2) continue;
    const members = new Set(frame.wraps);
    const attachments = relations.filter(({ from, to }) => members.has(from) || members.has(to));
    const targets = [...new Set(attachments.filter(({ from, to }) => members.has(from) && !framed.has(to))
      .map(({ to }) => to))].filter(id => {
      const incoming = relations.filter(({ from, to }) => from === id || to === id);
      return incoming.length === 2 && incoming.every(({ from, to }) => to === id && members.has(from))
        && incoming[0].from !== incoming[1].from;
    });
    if (targets.length < 2 || targets.length > 6
        || !attachments.some(edge => crossed.has(edge) && targets.includes(edge.to))) continue;
    const entries = attachments.filter(edge => !targets.includes(edge.to));
    const [entry] = entries;
    if (entries.length > 1 || (entry && (!members.has(entry.to) || framed.has(entry.from)
        || relations.some(edge => edge !== entry && (edge.from === entry.from || edge.to === entry.from))))) continue;
    const [first, second] = (entry ? [entry.to, ...frame.wraps.filter(id => id !== entry.to)] : frame.wraps)
      .map(id => boxes.get(id));
    const sinks = targets.map(id => boxes.get(id));
    for (const vertical of [false, true]) {
      const [span, depth] = vertical ? ['height', 'width'] : ['width', 'height'];
      const pad = frame.pad ?? 30;
      const separation = (first[span] + second[span]) / 2 + Math.max(...sinks.map(box => box[span])) + 16;
      const frameDepth = Math.max(first[depth], second[depth]) / 2 + pad;
      for (const reverse of [false, true]) {
        const moved = new Map(boxes);
        const place = (box, u, v) => {
          const cx = frame.x + frame.width / 2 + (vertical ? v : u);
          const cy = frame.y + frame.height / 2 + (vertical ? u : v);
          moved.set(box.id, { ...box, x: cx - box.width / 2, y: cy - box.height / 2, cx, cy });
        };
        place(first, -separation / 2, 0);
        place(second, separation / 2, 0);
        if (entry) {
          const source = boxes.get(entry.from);
          const leadingInset = vertical ? Math.max(pad, 24) : pad;
          const externalGap = vertical ? 38 : Math.max(62, horizontalLabelClearance(entry) - 30);
          const gap = Math.max(leadingInset + externalGap, vertical ? 68 : Math.max(92, horizontalLabelClearance(entry)));
          place(source, -separation / 2 - (first[span] + source[span]) / 2 - gap, 0);
        }
        const ordered = reverse ? [...sinks].reverse() : sinks;
        const split = Math.ceil(sinks.length / 2);
        for (const [stack, direction] of [[ordered.slice(0, split), -1], [ordered.slice(split), 1]]) {
          let offset = frameDepth + 12;
          for (const sink of stack) {
            place(sink, 0, direction * (offset + sink[depth] / 2));
            offset += sink[depth] + 36;
          }
        }
        yield moved;
      }
    }
  }
}

function hasClearAttachment(item, links, [across, span, inset, along, depth]) {
  // Edges leaving an enclosing frame live on the common ancestor.
  for (let group = item.parent?.parent; group; group = group.parent) {
    if (group.edges.some(edge => edge.originalFrom === item || edge.originalTo === item)) return false;
  }
  const [{ peer, target: endpoint }] = links.get(item);
  const before = item[along] + item[depth] <= peer[along];
  if (!before && item[along] < peer[along] + peer[depth]) return false;
  if (links.get(peer).some(link => link.member === endpoint && link.peer !== item
    && (link.peer[along] < peer[along]) === before)) return false;

  const track = endpoint[across] + endpoint[span] / 2;
  const covers = (box, center) => center >= box[across] && center <= box[across] + box[span];
  if (peer.children.some(other => other !== endpoint && covers(other, track)
    && (before ? other[along] < endpoint[along] : other[along] > endpoint[along]))) return false;
  const near = before ? item[along] + item[depth] : peer[along] + peer[depth];
  const far = before ? peer[along] : item[along];
  return ![...links.keys()].some(other => other[along] < far && other[along] + other[depth] > near
    && covers(other, peer[across] + peer[inset] + track));
}

function placeLeavesByAttachment(frames, links, layout, adjustedPeers, axes) {
  const [across, span, inset, along, depth] = axes;
  const ranks = new Map();
  for (const [item, attachments] of links) {
    if (item.children || !attachments.length) continue;
    const [{ member, peer, target: endpoint }] = attachments;
    if (!frames.includes(peer) || adjustedPeers.has(peer) || member !== item || endpoint.parent !== peer
      || attachments.some(link => link.target !== endpoint)) continue;
    if (!ranks.has(peer)) ranks.set(peer, new Map());
    // Keep round trips out of the slot exchange for single connections.
    const key = attachments.length === 1 ? `${item[along]}:${item[depth]}:${item[span]}` : item;
    const byRank = ranks.get(peer);
    if (!byRank.has(key)) byRank.set(key, []);
    const desired = peer[across] + peer[inset] + endpoint[across] + (endpoint[span] - item[span]) / 2;
    byRank.get(key).push({ item, desired });
  }

  // Keep the rank and card sizes. Allocate its existing slots in the same
  // order as the real attachment points, then translate the rank as a unit.
  const sameSizeRanks = Array.from(ranks.values(), (byRank) => [...byRank.values()]).flat();
  for (const leaves of sameSizeRanks) {
    if (leaves.length > 1 && leaves.every(({ desired }) => desired === leaves[0].desired)) continue;
    const byPosition = leaves.sort((a, b) => a.item[across] - b.item[across]);
    const slots = byPosition.map(({ item }) => item[across]);
    const ordered = [...byPosition].sort((a, b) => a.desired - b.desired);
    const [{ item }] = ordered;
    const items = new Set(ordered.map((leaf) => leaf.item));
    const blockers = [...links.keys()].filter((other) => !items.has(other)
      && other[along] < item[along] + item[depth] + attachmentGap
      && other[along] + other[depth] + attachmentGap > item[along]);

    const lower = -slots[0];
    const upper = layout[span] - slots.at(-1) - item[span];
    if (leaves.length === 1) {
      const [{ desired }] = leaves;
      const offset = desired - item[across];
      if (!offset || offset < lower || offset > upper || item.hasSelfConnection
        || item.hasOmittedBoundary || !hasClearAttachment(item, links, axes)) continue;

      // Check the whole slide, even when the destination itself is open.
      const start = Math.min(item[across], desired);
      const end = Math.max(item[across], desired) + item[span];
      if (blockers.some(other => start < other[across] + other[span] + attachmentGap
        && end + attachmentGap > other[across])) continue;
      item[across] = desired;
      continue;
    }
    const candidates = [0, lower, upper, ...ordered.map(({ desired }, i) => desired - slots[i])];
    for (const other of blockers) {
      for (const slot of slots) {
        candidates.push(other[across] - attachmentGap - item[span] - slot, other[across] + other[span] + attachmentGap - slot);
      }
    }
    const initial = byPosition.reduce((sum, leaf, index) => sum + Math.abs(leaf.desired - slots[index]), 0);
    let bestOffset = 0;
    let bestCost = Infinity;
    for (const offset of candidates) {
      if (offset < lower || offset > upper || slots.some((slot) => blockers.some((other) =>
        slot + offset + item[span] + attachmentGap > other[across] && slot + offset < other[across] + other[span] + attachmentGap))) continue;
      const cost = ordered.reduce((sum, leaf, index) => sum + Math.abs(leaf.desired - slots[index] - offset), 0);
      if (cost < bestCost || (cost === bestCost && Math.abs(offset) < Math.abs(bestOffset))) {
        bestCost = cost;
        bestOffset = offset;
      }
    }
    if (bestCost >= initial) continue;
    for (const [index, leaf] of ordered.entries()) leaf.item[across] = slots[index] + bestOffset;
  }
}

// The parent layout measures frames as boxes. The original endpoints let
// a shallow peer face the part of a frame it actually connects to.
export function placeFrameAttachments(group, layout, leadingAllowance, { relocatesLabels = false } = {}) {
  if (group.children.length > 24 || group.edges.length > 36) return;
  const frames = group.children.filter((item) => item.children && item.children.length <= 64);
  if (!frames.length) return;

  const axes = layout.vertical
    ? ['x', 'width', 'leftInset', 'y', 'height']
    : ['y', 'height', 'topPad', 'x', 'width'];
  const [across, span, inset, along, depth] = axes;
  const links = new Map(group.children.map((item) => [item, []]));
  for (const edge of group.edges) {
    const { from, to, originalFrom, originalTo, variant } = edge;
    links.get(from).push({ member: originalFrom, target: originalTo, peer: to, variant });
    links.get(to).push({ member: originalTo, target: originalFrom, peer: from, variant });
  }

  const localCenter = (item) => item[across] + item[span] / 2;
  const frameOrigin = (item) => item[across] + item[inset];
  const adjustedPeers = new Set();
  for (const frame of frames) {
    const attachments = links.get(frame);
    if (frame.parallel || attachments.length < 2 || frame.children.some((item) => item.children)) continue;
    const [{ peer }] = attachments;
    if (!frames.includes(peer) || peer.children.length <= frame.children.length ||
      attachments.some((link) => link.peer !== peer || link.member.parent !== frame || link.target.parent !== peer)) continue;

    const near = Math.min(...frame.children.map((item) => item[across]));
    const far = Math.max(...frame.children.map((item) => item[across] + item[span]));
    const origin = frameOrigin(frame);
    let improvement = 0;
    for (const { member, target } of attachments) {
      const center = localCenter(member);
      const destination = frameOrigin(peer) + localCenter(target);
      improvement += Math.abs(origin + center - destination)
        - Math.abs(origin + near + far - center - destination);
    }
    // Reflect across the occupied extent to keep the frame and rank the same size.
    if (improvement < 48) continue;
    for (const item of frame.children) item[across] = near + far - item[across] - item[span];
    adjustedPeers.add(peer);
  }
  placeLeavesByAttachment(frames, links, layout, adjustedPeers, axes);
  if (adjustedPeers.size) placeIsolatedPeers(group, layout, axes, links, adjustedPeers);
  if (group.members || !leadingAllowance || layout.parallel) return;
  placeOptionalFrames(group, layout, axes, leadingAllowance);
  placeTerminalCards(group, layout, axes, links, relocatesLabels);
}

function placeIsolatedPeers(group, layout, axes, links, adjustedPeers) {
  const [across, span, inset, along, depth] = axes;
  const localCenter = (item) => item[across] + item[span] / 2;
  const frameOrigin = (item) => item[across] + item[inset];

  const isolated = [];
  for (const [item, attachments] of links) {
    if (!attachments.length || (item.children && item.children.length !== 1)) continue;
    const [{ member, peer }] = attachments;
    if (!adjustedPeers.has(peer) ||
      attachments.some((link) => link.peer !== peer || link.target.parent !== peer || link.member !== member)) continue;
    const average = attachments.reduce((total, { target }) => total + localCenter(target), 0) / attachments.length;
    const anchor = member === item ? item[span] / 2 : item[inset] + localCenter(member);
    const emphasized = attachments.some(({ variant }) => variant === 'emphasis');
    isolated.push({ item, desired: frameOrigin(peer) + average - anchor, emphasized });
  }
  isolated.sort((a, b) => Number(b.emphasized) - Number(a.emphasized));

  // Keep each isolated peer on its rank. Move it only to an open slot with
  // enough room for routes, and keep the strongest flow nearest its endpoint.
  const limit = layout[span];
  for (const { item, desired } of isolated) {
    const blockers = group.children.filter((other) => other !== item
      && other[along] < item[along] + item[depth] + attachmentGap
      && other[along] + other[depth] + attachmentGap > item[along]);
    const clamped = Math.min(Math.max(0, desired), limit - item[span]);
    const slots = [clamped, ...blockers.flatMap((other) => [
      other[across] - item[span] - attachmentGap, other[across] + other[span] + attachmentGap,
    ])];
    let best = item[across];
    for (const position of slots) {
      if (position < 0 || position + item[span] > limit ||
        Math.abs(position - desired) >= Math.abs(best - desired)) continue;
      if (blockers.every((other) => position + item[span] + attachmentGap <= other[across]
        || position >= other[across] + other[span] + attachmentGap)) best = position;
    }
    if (Math.abs(item[across] - desired) > Math.abs(best - desired) + attachmentGap) item[across] = best;
  }
}

// An optional terminal frame may be ranked below its source frame even
// though the attachment is beside that source's incoming edges. Reuse
// space on the leading side when the endpoint is clear in that direction.
function placeOptionalFrames(group, layout, axes, leadingAllowance) {
  const [across, span, inset, along, depth] = axes;
  const depthInset = layout.vertical ? 'topPad' : 'leftInset';
  for (const edge of group.edges) {
    const { from: peer, to: frame, originalFrom: member, originalTo, variant } = edge;
    if (variant !== 'dashed' || !peer.children || frame.children?.length !== 1
      || member.parent !== peer || originalTo.parent !== frame || frame[along] < peer[along] + peer[depth]
      || group.edges.some((other) => other !== edge && (other.from === frame || other.to === frame))) continue;

    const center = (box, axis, size) => box[axis] + box[size] / 2;
    const track = center(member, across, span);
    const leading = peer[along] - frame[depth];
    if (leading < -leadingAllowance || peer.children.some((other) => other !== member
      && other[along] < member[along] && track >= other[across] && track <= other[across] + other[span])) continue;

    const onlyChild = frame.children[0];
    const target = peer[across] + peer[inset] + track;
    const anchor = frame[inset] + center(onlyChild, across, span);
    const memberAlong = peer[along] + peer[depthInset] + center(member, along, depth);
    const childAlong = frame[depthInset] + center(onlyChild, along, depth);
    const oldDistance = Math.abs(frame[across] + anchor - target) + Math.abs(frame[along] + childAlong - memberAlong);
    const desired = target - anchor;
    const blockers = group.children.filter((other) => other !== frame
      && other[along] < leading + frame[depth] && other[along] + other[depth] > leading);
    const candidates = [desired, ...blockers.flatMap((other) => [
      other[across] - frame[span] - attachmentGap, other[across] + other[span] + attachmentGap,
    ])];
    let best;
    let bestDistance = oldDistance / 2;
    for (const candidate of candidates) {
      if (candidate < 0 || candidate + frame[span] > layout[span]
        || blockers.some((other) => candidate < other[across] + other[span] + attachmentGap
          && candidate + frame[span] + attachmentGap > other[across])) continue;
      const distance = Math.abs(candidate - desired) + Math.abs(leading + childAlong - memberAlong);
      if (distance < bestDistance) {
        best = candidate;
        bestDistance = distance;
      }
    }
    if (best !== undefined) {
      frame[across] = best;
      frame[along] = leading;
    }
  }
}

// Bring a detached card to a clear exit on the side that already faces it.
function placeTerminalCards(group, layout, axes, links, relocatesLabels) {
  const [across, span, inset, along, depth] = axes;
  for (const edge of group.edges) {
    const { from: peer, to: card, originalFrom: member, variant } = edge;
    if (variant !== 'dashed' || !peer.children || card.children || member.parent !== peer
      || links.get(card).length !== 1) continue;
    // A straight downward route anchors its default label above its start,
    // inside the source card. Showcase can relocate that label.
    if (layout.vertical && edge.label && !relocatesLabels) continue;
    // Keep the label corridor beyond the frame, where the title cannot use it.
    const exit = peer[along] + peer[depth] + (layout.vertical ? 0 : horizontalLabelClearance(edge));
    if (card[along] < exit) continue;
    const track = member[across] + member[span] / 2;
    if (peer.children.some((other) => other !== member && other[along] > member[along]
      && track >= other[across] - 8 && track <= other[across] + other[span] + 8)) continue;
    const desired = peer[across] + peer[inset] + track - card[span] / 2;
    if (desired < 0 || desired + card[span] > layout[span]
      || card[along] - exit + Math.abs(card[across] - desired) < 2 * attachmentGap) continue;
    if (group.children.some((other) => other !== card && other !== peer
      && other[along] < exit + card[depth] && other[along] + other[depth] > exit
      && other[across] < desired + card[span] + attachmentGap
      && other[across] + other[span] + attachmentGap > desired)) continue;
    card[across] = desired;
    card[along] = exit;
  }
}
