import { asArray, rectsOverlap } from '../shared/geometry.mjs';
import { textUnits } from '../shared/utils.mjs';
import { directRouteInterference, orderFrameRows } from './frame-row-order.mjs';
import { placeFrameAttachments } from './frame-attachment-placement.mjs';
import { layOutParallelPaths } from './parallel-path-placement.mjs';
import { reciprocalPair } from './routing-geometry.mjs';
import { connectionLabelBoxAt, createArchitectureRouter, horizontalLabelClearance } from './routing.mjs';
import { straightChainPlacementDirection } from './straight-chain-placement.mjs';

const canvasMargin = 48;
const frameBottomReserve = 50;
const horizontalGap = 92;
const verticalGap = 96;
const islandGap = 72;
const comfortableWidth = 1040;
const maximumRowWidth = 1000;
const defaultComponentWidth = 120;
const emphasisPriority = 2;

export function boundaryInsets(pad = 30, composedTitle = false) {
  // The composed title rail needs 16px plus 4px on either side.
  return { side: pad, top: Math.max(pad, composedTitle ? 24 : 22), bottom: 20 };
}

function isPoint(value) {
  return Array.isArray(value) && value.length === 2 && value.every(Number.isFinite);
}

function membersOf(items, neighbors) {
  const seen = new Set();
  const groups = [];
  for (const item of items) {
    if (seen.has(item)) continue;
    const group = [item];
    seen.add(item);
    for (const current of group) {
      for (const neighbor of neighbors.get(current)) {
        if (seen.has(neighbor)) continue;
        seen.add(neighbor);
        group.push(neighbor);
      }
    }
    groups.push(group);
  }
  return groups;
}

// A weak component whose original edges all run between disjoint columns
// has a left-to-right topological order. Record it before local repairs.
export function directedColumns(boxes, connections) {
  const neighbors = new Map([...boxes.keys()].map(id => [id, new Set()]));
  const incoming = new Map([...boxes.keys()].map(id => [id, []]));
  for (const edge of connections) {
    if (!boxes.has(edge.from) || !boxes.has(edge.to)) continue;
    neighbors.get(edge.from).add(edge.to);
    neighbors.get(edge.to).add(edge.from);
    incoming.get(edge.to).push(edge);
  }
  const groups = [];
  for (const ids of membersOf(boxes.keys(), neighbors)) {
    if (ids.length < 5) continue;
    const links = ids.flatMap(id => incoming.get(id));
    if (links.some(({ from, to }) => boxes.get(from).x + boxes.get(from).width > boxes.get(to).x)) continue;
    const rank = new Map();
    const columns = [];
    for (const id of ids.sort((a, b) => boxes.get(a).x - boxes.get(b).x)) {
      const level = Math.max(0, ...incoming.get(id).map(({ from }) => rank.get(from) + 1));
      rank.set(id, level);
      (columns[level] ??= []).push(id);
    }
    if (columns.length < 4) continue;
    const sources = new Set(links.map(({ from }) => from));
    const sharedSinks = ids.flatMap(id => {
      if (sources.has(id)) return [];
      const parents = new Set(incoming.get(id).map(({ from }) => from));
      return parents.size > 1 ? [{ id, parents }] : [];
    });
    if (sharedSinks.length) groups.push({ columns, links, sharedSinks });
  }
  return groups;
}

function edgePriority(edge) {
  if (edge.variant === 'emphasis') return emphasisPriority;
  if (edge.variant === 'dashed') return 0;
  return 1;
}

// When the frames partition the graph they give us a second reading order.
// Prefer the one with fewer backward links. Preserve ties and leave nested
// or partial frames to the normal ranking pass.
export function frameComponentOrder({ components, boundaries }, connections) {
  if (!boundaries || boundaries.length < 4 || boundaries.length > 6
    || components.length > 20 || connections.length > 28) return components;
  const ids = boundaries.flatMap(frame => asArray(frame.wraps));
  if (ids.length !== components.length || new Set(ids).size !== ids.length) return components;
  const byId = new Map(components.map(c => [c.id, c]));
  const grouped = ids.map(id => byId.get(id));
  if (grouped.some(c => !c)) return components;
  function backward(order) {
    const rank = new Map(order.map((c, i) => [c.id, i]));
    return connections.filter(({ from, to }) => rank.get(from) > rank.get(to)).length;
  }
  return backward(grouped) < backward(components) ? grouped : components;
}

// Keep each source index attached to its relation through placement, routing
// and label search. Only the private plan may change order.
export function connectionPlan(arch, connections, inferredStructure) {
  const plan = connections.map((relation, relationIndex) => ({ relation, relationIndex }));
  if (!inferredStructure) return plan;

  const positions = new Map(arch.components.map(({ id }, index) => [id, index]));
  const compareText = (a, b) => a < b ? -1 : a > b ? 1 : 0;
  const compareIds = (a, b) => (positions.get(a) ?? positions.size) - (positions.get(b) ?? positions.size)
    || compareText(a, b);
  const framed = new Set(asArray(arch.boundaries).flatMap(frame => asArray(frame.wraps)));
  const incoming = new Map();
  for (const { from, to } of connections) {
    if (framed.size && (!framed.has(from) || framed.has(to))) continue;
    incoming.set(to, (incoming.get(to) ?? 0) + 1);
  }

  // A frame can collapse several sources into one placement vertex. Keep
  // individual attachments ahead of shared ones, then prefer the target
  // reached by more frame members.
  function compareAttachments(a, b) {
    const left = incoming.get(a.to) ?? 0;
    const right = incoming.get(b.to) ?? 0;
    if (left > 1 && right > 1) return right - left;
    return Number(left > 1) - Number(right > 1);
  }

  // Reverse postorder puts the last child on the main path. Visit a fork
  // of independent leaves backwards so its first component continues it.
  const sources = new Set(connections.map(edge => edge.from));
  const nonTerminalForks = new Set(connections.filter(({ to }) => sources.has(to) || incoming.get(to) > 1)
    .map(edge => edge.from));
  const parallelKey = edge => JSON.stringify([
    edge.variant, edge.label, edge.width, edge.change, edge.emphasis, edge.id,
  ]);
  plan.sort(({ relation: a }, { relation: b }) => {
    const bySource = (framed.size && compareAttachments(a, b)) || compareIds(a.from, b.from);
    if (bySource) return bySource;
    const byTarget = compareIds(a.to, b.to);
    if (byTarget) return framed.size || nonTerminalForks.has(a.from) ? byTarget : -byTarget;
    return edgePriority(b) - edgePriority(a) || compareText(parallelKey(a), parallelKey(b));
  });
  if (!framed.size) prioritizeReciprocalPairs(plan);
  return plan;
}

// A reciprocal pair competes for both ranking direction and the first free port.
// Plan the stronger direction first. Break ties by following a one-way path
// before preferring the endpoint fed by a stronger one-way link.
function prioritizeReciprocalPairs(plan) {
  const connections = plan.map(entry => entry.relation);
  const pairs = new Map();
  for (const [index, { from, to }] of connections.entries()) {
    if (from === to) continue;
    const key = JSON.stringify([from, to].sort());
    if (!pairs.has(key)) pairs.set(key, []);
    pairs.get(key).push(index);
  }
  const incoming = new Map();
  const oneWay = new Map();
  const reciprocal = [];
  for (const indices of pairs.values()) {
    const [i, j] = indices;
    if (indices.length === 2 && reciprocalPair(connections[i], connections[j])) {
      reciprocal.push(indices);
    } else if (indices.every(index => connections[index].from === connections[i].from)) {
      const edge = connections[i];
      if (!oneWay.has(edge.from)) oneWay.set(edge.from, []);
      oneWay.get(edge.from).push(edge.to);
      const best = Math.max(...indices.map(index => edgePriority(connections[index])));
      incoming.set(edge.to, Math.max(incoming.get(edge.to) ?? -1, best));
    }
  }
  if (!reciprocal.length) return;

  function hasOneWayPath({ from, to }) {
    // Set iteration includes newly added nodes and visits each one only once.
    const visited = new Set([from]);
    for (const id of visited) {
      for (const next of oneWay.get(id) ?? []) {
        if (next === to) return true;
        visited.add(next);
      }
    }
    return false;
  }

  for (const [i, j] of reciprocal) {
    const first = connections[i];
    const second = connections[j];
    const priority = edgePriority(second) - edgePriority(first)
      || Number(hasOneWayPath(second)) - Number(hasOneWayPath(first))
      || (incoming.get(second.from) ?? -1) - (incoming.get(first.from) ?? -1);
    if (priority > 0) [plan[i], plan[j]] = [plan[j], plan[i]];
  }
}

function directedRelationships(items, edges, orderFrames) {
  const pairs = new Map();
  const balance = orderFrames ? new Map() : null;
  for (const edge of edges) {
    if (edge.from === edge.to) continue;
    const a = Math.min(edge.from.index, edge.to.index);
    const b = Math.max(edge.from.index, edge.to.index);
    const key = `${a}:${b}`;
    const previous = pairs.get(key);
    if (!previous || edgePriority(edge) > edgePriority(previous)) {
      pairs.set(key, edge);
      balance?.set(key, 1);
    } else if (orderFrames && (edge.from.children || edge.to.children) && edgePriority(edge) === edgePriority(previous)) {
      // Several distinct attachments can collapse to the same pair of
      // sibling frames. Rank by the prevailing direction at equal priority.
      const votes = balance.get(key) + (previous.from === edge.from ? 1 : -1);
      if (votes < 0) pairs.set(key, edge);
      balance.set(key, Math.abs(votes));
    }
  }

  const outgoing = new Map(items.map((item) => [item, []]));
  const incoming = new Map(items.map((item) => [item, []]));
  const neighbors = new Map(items.map((item) => [item, []]));
  for (const edge of pairs.values()) {
    outgoing.get(edge.from).push(edge);
    incoming.get(edge.to).push(edge);
    neighbors.get(edge.from).push(edge.to);
    neighbors.get(edge.to).push(edge.from);
  }
  for (const edges of outgoing.values()) {
    edges.sort((a, b) => edgePriority(b) - edgePriority(a));
  }
  return { outgoing, incoming, neighbors };
}

function forwardOrder(items, incoming, outgoing) {
  const roots = items.filter((item) => incoming.get(item).length === 0);
  const feedbackTargets = items.filter((item) => incoming.get(item).length > 0
    && incoming.get(item).every((edge) => edge.variant === 'dashed'));
  return depthFirstOrder([...roots, ...feedbackTargets, ...items], outgoing, edge => edge.to);
}

// A depth-first walk ignores edges that return to an active ancestor for ranking.
// Those relationships still reach the router with their original directions.
export function depthFirstOrder(starts, outgoing, target) {
  const state = new Map();
  const backward = new Set();
  const finished = [];
  for (const root of starts) {
    if (state.has(root)) continue;
    state.set(root, 'active');
    const stack = [{ item: root, next: 0 }];
    while (stack.length) {
      const frame = stack.at(-1);
      const edges = outgoing.get(frame.item);
      if (frame.next === edges.length) {
        state.set(frame.item, 'finished');
        finished.push(frame.item);
        stack.pop();
        continue;
      }
      const edge = edges[frame.next++];
      const to = target(edge);
      if (state.get(to) === 'active') backward.add(edge);
      if (state.has(to)) continue;
      state.set(to, 'active');
      stack.push({ item: to, next: 0 });
    }
  }
  return { order: finished.reverse(), backward };
}

// Keep shared targets between the outer branches when their preferred lanes
// leave enough clearance for all cards in the rank.
function fitBalancedColumn(column, preferred, crossGap) {
  if (column.length < 2) return false;
  const first = column[0];
  const tail = column.at(-1);
  const desiredSpan = preferred.get(tail) - preferred.get(first);
  const interiorHeight = column.slice(1, -1).reduce((sum, item) => sum + item.height, 0);
  const fittingGap = (desiredSpan - interiorHeight - (first.height + tail.height) / 2) / (column.length - 1);
  if (fittingGap < 40) return false;

  const gap = Math.min(crossGap, fittingGap);
  tail.y = preferred.get(tail) - tail.height / 2;
  for (let i = column.length - 2; i > 0; i--) {
    const item = column[i];
    item.y = column[i + 1].y - gap - item.height;
  }
  first.y = preferred.get(first) - first.height / 2;
  for (let i = 1; i < column.length - 1; i++) {
    const item = column[i];
    const previous = column[i - 1];
    item.y = Math.max(previous.y + previous.height + gap, Math.min(item.y, preferred.get(item) - item.height / 2));
  }
  return true;
}

// Alternate median sweeps across neighbouring ranks. Each island is
// scoped to one parent frame. Reuse the existing gaps and total height
// even when exchanging cards of unlike sizes.
function sweepColumns(columns, incoming, outgoing, rank) {
  const center = item => item.y + item.height / 2;
  for (const forward of [true, false, true, false]) {
    for (const column of forward ? columns : columns.slice().reverse()) {
      if (column.length < 2) continue;
      const gaps = column.map((item, i) => i ? item.y - column[i - 1].y - column[i - 1].height : 0);
      const target = new Map();
      for (const item of column) {
        const neighbors = (forward ? incoming : outgoing).get(item)
          .map(edge => forward ? edge.from : edge.to)
          .filter(peer => forward ? rank.get(peer) < rank.get(item) : rank.get(peer) > rank.get(item))
          .map(center).sort((a, b) => a - b);
        const mid = neighbors.length / 2;
        target.set(item, neighbors.length ? (neighbors[Math.floor(mid)] + neighbors[Math.ceil(mid) - 1]) / 2 : center(item));
      }
      let y = column[0].y;
      column.sort((a, b) => target.get(a) - target.get(b));
      for (const [i, item] of column.entries()) {
        item.y = y + gaps[i];
        y = item.y + item.height;
      }
    }
  }
}

function layOutIsland(items, edges, incoming, outgoing, vertical, {
  alternateTies = false, centerDependency = false, alignExternalSource = false,
  balanceFanOut = false, orderTerminalSources = false, orderFrames = false, medianOrder = false, compactLayers = false,
} = {}) {
  const { order, backward } = forwardOrder(items, incoming, outgoing);
  const parents = new Map();
  const rank = new Map();
  const pathWeight = new Map();
  const predecessor = new Map();
  const columns = [];
  let last;
  for (const item of order) {
    let column = 0;
    let weight = 0;
    const usable = incoming.get(item).filter((edge) => !backward.has(edge));
    const strong = usable.filter((edge) => edge.variant !== 'dashed');
    parents.set(item, strong.length ? strong : usable);
    for (const edge of parents.get(item)) {
      const nextColumn = rank.get(edge.from) + 1;
      const nextWeight = pathWeight.get(edge.from) + edgePriority(edge);
      if (nextColumn > column || (nextColumn === column && nextWeight > weight)) {
        column = nextColumn;
        weight = nextWeight;
        predecessor.set(item, edge.from);
      }
    }
    rank.set(item, column);
    pathWeight.set(item, weight);
    (columns[column] ??= []).push(item);
    if (!last || column > rank.get(last) || (column === rank.get(last) && weight > pathWeight.get(last))) {
      last = item;
    }
  }

  const spine = new Set();
  for (let item = last; item; item = predecessor.get(item)) spine.add(item);
  if (orderFrames) {
    // A source used by just one frame needn't cross every earlier layer.
    for (const item of [...columns[0]]) {
      const [edge, next] = outgoing.get(item);
      if (item.children || spine.has(item) || incoming.get(item).length || !edge?.to.children || next) continue;
      const target = rank.get(edge.to) - 1;
      if (target <= 0) continue;
      columns[0].splice(columns[0].indexOf(item), 1);
      columns[target].push(item);
      rank.set(item, target);
    }
  }
  const roots = columns[0];
  const terminalTargets = orderTerminalSources && roots.length >= 6
    && roots.every(item => !incoming.get(item).length && outgoing.get(item).length === 1
      && spine.has(outgoing.get(item)[0].to))
    ? new Map(roots.map(item => [item, rank.get(outgoing.get(item)[0].to)])) : null;
  // Keep sources that join the same point on the main path together when
  // their document order would otherwise take a later branch first.
  const orderSources = terminalTargets && new Set(terminalTargets.values()).size >= 3
    && [...roots].sort((a, b) => a.index - b.index).some((item, index, documentOrder) =>
      index > 0 && terminalTargets.get(item) < terminalTargets.get(documentOrder[index - 1]));
  const gaps = Array(columns.length).fill(compactLayers ? 52 : vertical ? 68 : horizontalGap);
  for (const edge of vertical ? [] : edges) {
    if (!edge.label) continue;
    const first = Math.min(rank.get(edge.from), rank.get(edge.to));
    if (first === Math.max(rank.get(edge.from), rank.get(edge.to))) continue;
    gaps[first] = Math.max(gaps[first], horizontalLabelClearance(edge));
  }

  const crossGap = compactLayers ? 40 : vertical ? 64 : verticalGap;
  let columnX = 0;
  let right = 0;
  for (const [index, column] of columns.entries()) {
    const preferred = new Map();
    let columnWidth = 0;
    for (const item of column) {
      columnWidth = Math.max(columnWidth, item.width);
      const predecessors = parents.get(item);
      const desiredY = predecessors.length
        ? predecessors.reduce((sum, edge) => sum + edge.from.y + edge.from.height / 2, 0) / predecessors.length
        : 0;
      preferred.set(item, !balanceFanOut && spine.has(item) ? 0 : desiredY);
    }
    // Try putting every other tied sibling across the main path. The
    // normal order stays authoritative unless it needlessly blocks routes.
    const anchorOrder = column.find((item) => spine.has(item))?.index ?? 0;
    const side = (item) => alternateTies ? Math.abs(item.index - anchorOrder) % 2 : 0;
    column.sort((a, b) => (index === 0 && orderSources ? terminalTargets.get(a) - terminalTargets.get(b) : 0)
      || preferred.get(a) - preferred.get(b) || side(a) - side(b) || a.index - b.index);

    if (index === 0 && alignExternalSource) {
      // A root that joins the main path partway through can be separated
      // from that path by an earlier branch. Try it beside the path while
      // keeping it on the same side and preserving the other roots' order.
      const sources = column.filter((item) => {
        const [edge, next] = outgoing.get(item);
        return !spine.has(item) && !incoming.get(item).length && edge && !next
          && spine.has(edge.to) && edge.to !== last && rank.get(edge.to) > 1;
      });
      if (sources.length === 1) {
        const sourceIndex = column.indexOf(sources[0]);
        const spineIndex = column.findIndex((item) => spine.has(item));
        const [source] = column.splice(sourceIndex, 1);
        column.splice(sourceIndex < spineIndex ? spineIndex - 1 : spineIndex + 1, 0, source);
      }
    }
    if (!balanceFanOut || !fitBalancedColumn(column, preferred, crossGap)) {
      const anchorIndex = Math.max(0, column.findIndex((item) => spine.has(item)));
      const anchor = column[anchorIndex];
      anchor.y = preferred.get(anchor) - anchor.height / 2;
      for (let i = anchorIndex + 1; i < column.length; i++) {
        const previous = column[i - 1];
        const item = column[i];
        item.y = Math.max(previous.y + previous.height + crossGap, preferred.get(item) - item.height / 2);
      }
      for (let i = anchorIndex - 1; i >= 0; i--) {
        const next = column[i + 1];
        const item = column[i];
        item.y = Math.min(next.y - item.height - crossGap, preferred.get(item) - item.height / 2);
      }
      if (balanceFanOut && column.length > 1) {
        const first = column[0];
        const tail = column.at(-1);
        const midpoint = (first.y + first.height / 2 + tail.y + tail.height / 2) / 2;
        const desired = (preferred.get(first) + preferred.get(tail)) / 2;
        for (const item of column) item.y += desired - midpoint;
      }
    }
    for (const item of column) item.x = columnX + (columnWidth - item.width) / 2;
    right = columnX + columnWidth;
    columnX = right + gaps[index];
  }
  if (medianOrder) sweepColumns(columns, incoming, outgoing, rank);
  if (balanceFanOut) {
    for (let index = columns.length - 2; index >= 0; index--) {
      if (columns[index].length !== 1) continue;
      const [item] = columns[index];
      const targets = outgoing.get(item).filter(edge => !backward.has(edge) && rank.get(edge.to) === index + 1);
      if (targets.length < 2) continue;
      item.y = targets.reduce((sum, { to }) => sum + to.y + to.height / 2, 0) / targets.length - item.height / 2;
    }
  }
  let top = Infinity;
  let bottom = -Infinity;
  for (const item of items) {
    top = Math.min(top, item.y);
    bottom = Math.max(bottom, item.y + item.height);
  }
  const emphasizedSpine = pathWeight.get(last) === emphasisPriority * rank.get(last);
  if (centerDependency && emphasizedSpine) placeSharedDependency(items, edges, spine, rank, right);
  return { items, width: right, height: bottom - top, top };
}

function placeSharedDependency(items, edges, spine, rank, width) {
  if (spine.size !== items.length - 1) return;
  const dependency = items.find((item) => !spine.has(item));
  if (edges.some((edge) => edge.from === dependency)) return;
  const links = edges.filter((edge) => edge.to === dependency);
  if (links.length < 2 || links.some((edge) => edge.variant === 'emphasis')) return;

  // A single shared dependency can sit beside the phases that use it,
  // instead of extending the time-ordered path after the last phase.
  const ranks = links.map(({ from }) => rank.get(from));
  if (Math.max(...ranks) - Math.min(...ranks) < 2) return;
  const centers = links.map(({ from }) => from.x + from.width / 2);
  const x = (Math.min(...centers) + Math.max(...centers) - dependency.width) / 2;
  if (x < 0 || x + dependency.width > width) return;
  const clearance = 24;
  const space = { x: x - clearance, y: dependency.y - clearance,
    width: dependency.width + clearance * 2, height: dependency.height + clearance * 2 };
  if (items.every((item) => item === dependency || !rectsOverlap(item, space))) dependency.x = x;
}

function layOutReciprocalPeers(items, edges, incoming, outgoing, allowedWidth) {
  if (items.some((item) => item.hasSelfConnection)) return;
  const hub = items.find((item) => incoming.get(item).length + outgoing.get(item).length === 2);
  if (!hub) return;
  const peers = items.filter((item) => item !== hub);
  const links = peers.map((peer) => edges.filter(({ from, to }) =>
    (from === hub && to === peer) || (from === peer && to === hub)));
  if (links[0].length + links[1].length !== edges.length) return;
  // A standard card has room for three horizontal ports on one side.
  if (links.some((pair) => pair.length > 3 || !pair.some(({ from }) => from === hub)
    || !pair.some(({ to }) => to === hub))) return;

  // The ranked layout already picked the main path by edge priority.
  // Keep that peer facing the same way and give the off-row peer the free side.
  const cy = (item) => item.y + item.height / 2;
  const [first, second] = peers;
  if (Math.sign(first.x - hub.x) !== Math.sign(second.x - hub.x)) return;
  const primary = peers.find((peer) => cy(peer) === cy(hub));
  if (!primary) return;
  const secondary = primary === first ? second : first;
  const [left, right] = primary.x > hub.x ? [secondary, primary] : [primary, secondary];
  const gaps = new Map(peers.map((peer, i) => [peer, Math.max(horizontalGap,
    ...links[i].map(horizontalLabelClearance))]));
  const width = left.width + gaps.get(left) + hub.width + gaps.get(right) + right.width;
  if (width > allowedWidth) return;
  left.x = 0;
  hub.x = left.width + gaps.get(left);
  right.x = width - right.width;
  const height = Math.max(...items.map((item) => item.height));
  for (const item of items) item.y = (height - item.height) / 2;
  return { items, width, height, top: 0 };
}

function chooseIslandLayout(items, edges, incoming, outgoing, vertical, allowAlternate, allowedWidth, {
  balanceFanOut, orderTerminalSources, orderFrames, medianOrder, compactLayers,
}) {
  const small = items.length >= 4 && items.length <= 24 && edges.length <= 36;
  const threeNodeCandidate = !vertical && items.length === 3 && edges.length >= 4 && edges.length <= 6;
  const allowsAlternatives = allowAlternate && (small || threeNodeCandidate)
    && items.every((item) => !item.children && !item.parent.members);
  const smallUnframed = small && allowsAlternatives;
  // For an unframed merge, keep the branch nearest the terminal in component
  // order on the spine when both the column and path weight tie.
  if (smallUnframed) {
    for (const target of items) {
      const parents = incoming.get(target);
      if (outgoing.get(target).length || parents.length < 2) continue;
      const distance = edge => Math.abs(edge.from.index - target.index);
      parents.sort((a, b) => distance(a) - distance(b));
    }
  }
  const options = { centerDependency: smallUnframed, balanceFanOut, orderFrames, medianOrder, compactLayers };
  const layout = layOutIsland(items, edges, incoming, outgoing, vertical, options);
  if (allowsAlternatives && threeNodeCandidate) {
    const reciprocal = layOutReciprocalPeers(items, edges, incoming, outgoing, allowedWidth);
    if (reciprocal) return reciprocal;
  }
  const tryTerminalOrder = orderTerminalSources && !vertical && items.length >= 24;
  if (!smallUnframed && !tryTerminalOrder) return layout;
  const score = directRouteInterference(items, edges);
  if (score < (tryTerminalOrder ? 1 : 2)) return layout;
  const positions = items.map(({ x, y }) => [x, y]);
  const alternatives = tryTerminalOrder ? [{ orderTerminalSources: true }] : [];
  if (smallUnframed && score >= 2) {
    alternatives.push({ alternateTies: true });
    if (vertical) alternatives.push({ alignExternalSource: true });
  }
  for (const alternative of alternatives) {
    const alternate = layOutIsland(items, edges, incoming, outgoing, vertical, { ...options, ...alternative });
    const minimumImprovement = alternative.orderTerminalSources ? 1 : 2;
    if (alternate.width <= layout.width && alternate.height <= layout.height
      && directRouteInterference(items, edges) <= score - minimumImprovement) return alternate;
  }
  for (const [index, item] of items.entries()) [item.x, item.y] = positions[index];
  return layout;
}

function layOutSiblings(items, edges, vertical, allowParallel, allowedWidth, options) {
  if (!items.length) return { width: 0, height: 0 };
  const { outgoing, incoming, neighbors } = directedRelationships(items, edges, options.orderFrames);
  const islands = membersOf(items, neighbors).map((group) => ({ group, edges: [] }));
  const islandFor = new Map();
  for (const island of islands) {
    for (const item of island.group) islandFor.set(item, island);
  }
  for (const edge of edges) islandFor.get(edge.from).edges.push(edge);
  const layouts = islands.map(({ group, edges }) => {
    const direction = straightChainPlacementDirection(group, edges);
    const islandVertical = direction?.vertical ?? vertical;
    if (islandVertical) {
      for (const item of group) [item.width, item.height] = [item.height, item.width];
    }
    const layout = (allowParallel && !direction && layOutParallelPaths(group, edges, neighbors, islandVertical))
      || chooseIslandLayout(group, edges, incoming, outgoing, islandVertical, allowParallel, allowedWidth, options);
    for (const item of group) {
      item.y -= layout.top;
      if (direction?.reverse) item.x = layout.width - item.x - item.width;
      if (islandVertical) {
        [item.x, item.y] = [item.y, item.x];
        [item.width, item.height] = [item.height, item.width];
      }
    }
    if (islandVertical) [layout.width, layout.height] = [layout.height, layout.width];
    return { ...layout, edges };
  });
  layouts.sort((a, b) => b.items.length - a.items.length);
  const rowLimit = Math.max(Math.min(maximumRowWidth, allowedWidth), layouts[0].width);
  let x = 0;
  let y = 0;
  let rowHeight = 0;
  let width = 0;
  for (const [index, initial] of layouts.entries()) {
    let layout = initial;
    if (x > 0 && x + layout.width > rowLimit) {
      x = 0;
      y += rowHeight + islandGap;
      rowHeight = 0;
    }
    // Fit a disconnected pair across its own final row. Its direction is
    // independent of the main flow, and earlier rows keep their geometry.
    if (allowParallel && vertical && x === 0 && y > 0 && index === layouts.length - 1
      && !layout.items[0].parent.members
      && layout.items.length === 2 && layout.edges.length === 1
      && layout.items.every((item) => !item.children)) {
      const [edge] = layout.edges;
      const gap = Math.max(horizontalGap, horizontalLabelClearance(edge));
      if (edge.from.width + gap + edge.to.width <= Math.min(rowLimit, width)) {
        layout = layOutIsland(layout.items, layout.edges, incoming, outgoing, false);
        for (const item of layout.items) item.y -= layout.top;
      }
    }
    for (const item of layout.items) {
      item.x += x;
      item.y += y;
    }
    width = Math.max(width, x + layout.width);
    rowHeight = Math.max(rowHeight, layout.height);
    x += layout.width + islandGap;
  }
  return { width, height: y + rowHeight, parallel: layouts.length === 1 && layouts[0].parallel, vertical };
}

function fitSiblingLayout(items, edges, allowParallel, viewBox, options) {
  const allowedWidth = viewBox ? viewBox[0] - canvasMargin : comfortableWidth;
  const allowedHeight = viewBox ? viewBox[1] - canvasMargin : Infinity;
  const overflow = ({ width, height }) => Math.max(0, width - allowedWidth) + Math.max(0, height - allowedHeight);
  // A wide fan inside a frame can face its upstream and downstream groups
  // directly, instead of running a second axis across their attachments.
  if (options.orderFrames && items[0]?.parent.members && edges.length > 1) {
    return layOutSiblings(items, edges, true, allowParallel, allowedWidth, options);
  }
  const horizontal = layOutSiblings(items, edges, false, allowParallel, allowedWidth, options);
  if (!overflow(horizontal) && !options.alternateAxis) return horizontal;

  const positions = items.map(({ x, y }) => [x, y]);
  const vertical = layOutSiblings(items, edges, true, allowParallel, allowedWidth, options);
  if ((overflow(vertical) < overflow(horizontal)) !== Boolean(options.alternateAxis)) return vertical;
  for (const [index, item] of items.entries()) [item.x, item.y] = positions[index];
  return horizontal;
}

// Build boxes for disjoint/nested frames first, then place those boxes among
// their peer components. A boundary that shares only some members with another
// can still be rendered, but cannot be represented in this packing tree.
export function boundaryHierarchy(boundaries, byId, { strict = false } = {}) {
  const root = { children: [], edges: [], pad: 0, topPad: 0, titleWidth: 0 };
  const groups = boundaries.map((boundary) => ({
    frame: boundary, kind: boundary.kind ?? 'region',
    members: new Set(asArray(boundary.wraps).map((id) => byId.get(id)).filter(Boolean)),
    children: [],
    edges: [],
    index: Infinity,
    pad: boundary.pad ?? 30,
    titleWidth: textUnits(boundary.label) * 5.4 + 18,
  })).filter((group) => group.members.size > 0);
  // Speculative tiers need an exact partition. The legacy packer can
  // still place malformed inputs for their normal validation diagnostics.
  if (strict && (groups.length !== boundaries.length
      || groups.some(group => group.members.size !== group.frame.wraps.length))) return;
  groups.sort((a, b) => b.members.size - a.members.size);
  const owners = new Map();
  for (const group of groups) {
    const first = group.members.values().next().value;
    const parent = owners.get(first) ?? root;
    if ([...group.members].some((item) => (owners.get(item) ?? root) !== parent)) {
      if (strict) return;
      // Moving a member can still expand the rendered boundary around a non-member.
      for (const item of group.members) item.hasOmittedBoundary = true;
      continue;
    }
    if (parent.members?.size === group.members.size) {
      if (strict) return;
      parent.pad = Math.max(parent.pad, group.pad);
      parent.topPad = Math.max(parent.pad, 24);
      parent.titleWidth = Math.max(parent.titleWidth, group.titleWidth);
      continue;
    }
    group.parent = parent;
    group.topPad = Math.max(group.pad, 24);
    parent.children.push(group);
    for (const item of group.members) {
      owners.set(item, group);
      group.index = Math.min(group.index, item.index);
    }
  }
  for (const item of byId.values()) {
    item.parent = owners.get(item) ?? root;
    item.parent.children.push(item);
  }
  return root;
}

function distributeEdges(byId, connections) {
  for (const edge of connections) {
    const originalFrom = byId.get(edge?.from);
    const originalTo = byId.get(edge?.to);
    let from = originalFrom;
    let to = originalTo;
    if (!from || !to) continue;
    if (from === to) {
      from.hasSelfConnection = true;
      continue;
    }
    const ancestors = new Map();
    for (let item = from; item.parent; item = item.parent) ancestors.set(item.parent, item);
    while (!ancestors.has(to.parent)) to = to.parent;
    from = ancestors.get(to.parent);
    to.parent.edges.push({ ...edge, from, to, originalFrom, originalTo });
  }
}

// Align an isolated peer with its actual endpoint inside a parallel-path
// region. A clear perpendicular exit keeps that route outside the branch lanes.
function placeParallelPeer(group) {
  if (group.children.length !== 2 || group.edges.length !== 1) return;
  const [edge] = group.edges;
  const inner = [edge.from, edge.to].find((item) => item.parallel);
  if (!inner) return;
  const [member, other, peer] = inner === edge.from
    ? [edge.originalFrom, edge.originalTo, edge.to]
    : [edge.originalTo, edge.originalFrom, edge.from];
  if (member.parent !== inner || (other !== peer &&
    (other.parent !== peer || peer.children.length !== 1))) return;

  const [axis, length, across, span, inset, acrossInset] = inner.vertical
    ? ['x', 'width', 'y', 'height', 'leftInset', 'topPad']
    : ['y', 'height', 'x', 'width', 'topPad', 'leftInset'];
  const track = member[across] + inner[acrossInset] + member[span] / 2;
  const center = member[axis] + inner[inset] + member[length] / 2;
  const clear = (direction) => inner.children.every((child) => {
    if (child === member) return true;
    const from = child[axis] + inner[inset];
    const near = child[across] + inner[acrossInset];
    return (direction > 0 ? from + child[length] <= center : from >= center)
      || track < near - 8 || track > near + child[span] + 8;
  });
  const directions = center <= inner[length] / 2 ? [-1, 1] : [1, -1];
  const side = directions.find(clear);
  if (!side) return;

  const gap = Math.max(islandGap, edge.label ? connectionLabelBoxAt(edge, [0, 0]).width + 20 : 0);
  const peerCenter = other === peer ? other[span] / 2
    : other[across] + peer[acrossInset] + other[span] / 2;
  inner[axis] = side < 0 ? peer[length] + gap : 0;
  peer[axis] = side > 0 ? inner[length] + gap : 0;
  inner[across] = Math.max(0, peerCenter - track);
  peer[across] = Math.max(0, track - peerCenter);
  return {
    width: Math.max(inner.x + inner.width, peer.x + peer.width),
    height: Math.max(inner.y + inner.height, peer.y + peer.height),
  };
}

// Sibling regions in the packing tree are disjoint. Anchoring the spine
// on another target can push the upstream center outside the downstream span.
function regionsOutOfProjection(edges) {
  return edges.some(({ from, to }) => {
    if (from.kind !== 'region' || to.kind !== 'region' || from.y + from.height > to.y) return false;
    const center = from.x + from.width / 2;
    return center < to.x || center > to.x + to.width;
  });
}

function idealPositions(root, { allowParallel, viewBox, relocatesLabels, balanceRegions, ...options }) {
  const groups = [root];
  for (const group of groups) {
    for (const child of group.children) {
      if (child.children) groups.push(child);
    }
  }
  for (const group of [...groups].reverse()) {
    group.children.sort((a, b) => a.index - b.index);
    let layout = fitSiblingLayout(group.children, group.edges, allowParallel, viewBox, options);
    if (group === root && balanceRegions && layout.vertical && regionsOutOfProjection(group.edges)) {
      const positions = group.children.map(({ x, y }) => [x, y]);
      const balanced = fitSiblingLayout(group.children, group.edges, allowParallel, viewBox,
        { ...options, balanceFanOut: true });
      if (balanced.width < layout.width && balanced.height <= layout.height && !regionsOutOfProjection(group.edges)) {
        layout = balanced;
      } else {
        for (const [index, item] of group.children.entries()) [item.x, item.y] = positions[index];
      }
    }
    group.parallel = layout.parallel;
    group.vertical = layout.vertical;
    const parallelPeer = placeParallelPeer(group);
    if (allowParallel && !parallelPeer) placeFrameAttachments(group, layout, canvasMargin / 2, { relocatesLabels });
    const { width, height } = parallelPeer ?? layout;
    group.width = Math.max(width + group.pad * 2, group.titleWidth);
    group.leftInset = (group.width - width) / 2;
    group.height = height + group.topPad + (group === root ? 0 : frameBottomReserve);
  }

  root.x = canvasMargin;
  root.y = canvasMargin;
  const oneRow = children => children.every(item =>
    item.y + item.height / 2 === children[0].y + children[0].height / 2);
  for (const group of groups) {
    const singleRow = oneRow(group.children);
    for (const child of group.children) {
      // Parent ranks use the center of the reserved frame, including its
      // trailing routing space. Align the visible row with that center.
      if (allowParallel && child.frame && child.frame.pad === undefined
          && (options.balanceFanOut || (singleRow && oneRow(child.children)))) {
        child.topPad = (child.topPad + frameBottomReserve) / 2;
      }
      child.x += group.x + group.leftInset;
      child.y += group.y + group.topPad;
    }
  }
  if (options.orderFrames) orderFrameRows(groups);
}

// Search the intended column first and then obstacle sides. Within a column,
// one sweep in each direction finds the nearest gap between occupied intervals.
function nearestFreePosition(x, y, minX, minY, obstacles, maxX = Infinity, maxY = Infinity) {
  if (maxX < minX || maxY < minY) return undefined;
  const startY = Math.min(y, maxY);
  const columns = new Set([Math.min(x, maxX)]);
  if (Number.isFinite(maxX)) {
    columns.add(minX);
    columns.add(maxX);
  }
  for (const { left, right } of obstacles) {
    if (Number.isFinite(left) && left >= minX && left <= maxX) columns.add(left);
    if (Number.isFinite(right) && right >= minX && right <= maxX) columns.add(right);
  }
  const intervals = [...obstacles].sort((a, b) => a.top - b.top);
  let closest;
  let distance = Infinity;
  for (const column of [...columns].sort((a, b) => Math.abs(a - x) - Math.abs(b - x))) {
    const dx = Math.abs(column - x);
    if (dx >= distance) break;
    const blocked = intervals.filter((box) => column > box.left && column < box.right);
    let below = startY;
    let above = startY;
    for (const box of blocked) if (below > box.top && below < box.bottom) below = box.bottom;
    // Upper ends, rather than lower ends, order the upward sweep when the
    // forbidden intervals overlap or contain each other.
    blocked.sort((a, b) => b.bottom - a.bottom);
    for (const box of blocked) if (above > box.top && above < box.bottom) above = box.top;
    for (const row of [below, above]) {
      const drift = dx + Math.abs(row - y);
      if (Number.isFinite(row) && row >= minY && row <= maxY && drift < distance) {
        closest = [column, row];
        distance = drift;
      }
    }
  }
  return closest;
}

function avoidPinnedComponents(byId, connections, boundaries, viewBox, composedTitle, fixedCanvasRecovery) {
  const items = [...byId.values()];
  const pinned = items.filter((item) => item.pin);
  const fixedRoutes = connections.filter((edge) => asArray(edge?.via).length
    && byId.get(edge.from)?.pin && byId.get(edge.to)?.pin);
  const anchoredRouter = fixedRoutes.length ? createArchitectureRouter(new Map([...byId]
    .filter(([, item]) => item.pin)
    .map(([id, { pin: [x, y], width, height }]) => [id, { id, x, y, width, height, cx: x + width / 2, cy: y + height / 2 }])), fixedRoutes) : null;
  const anchoredEdges = new Set(fixedRoutes);
  const authoredGeometry = connections.flatMap((edge) => {
    // When both endpoints are pinned, reserve the approach to the ordered
    // waypoints too. With inferred endpoints only the authored points and
    // the segments between them are known at placement time.
    const points = anchoredEdges.has(edge) ? anchoredRouter.pathFor(edge).points : asArray(edge?.via).filter(isPoint);
    const corridors = points.slice(1).map(([x, y], index) => {
      const [a, b] = points[index];
      return { x: Math.min(x, a), y: Math.min(y, b), width: Math.abs(x - a), height: Math.abs(y - b) };
    });
    if (points.length === 1) corridors.push({ x: points[0][0], y: points[0][1], width: 0, height: 0 });
    if (edge?.label && isPoint(edge.labelAt)) corridors.push(connectionLabelBoxAt(edge, edge.labelAt));
    return corridors;
  });
  if (!pinned.length && !authoredGeometry.length) {
    // Frames with partially overlapping memberships cannot all be packing
    // groups. Keep every authored frame inside the origin without changing
    // relative placement or converting any inferred coordinates into pins.
    let dx = 0;
    let dy = 0;
    for (const boundary of boundaries) {
      const pad = boundary.pad ?? 30;
      for (const id of asArray(boundary.wraps)) {
        const item = byId.get(id);
        if (!item) continue;
        dx = Math.max(dx, pad - item.x);
        dy = Math.max(dy, Math.max(pad, 24) - item.y);
      }
    }
    if (dx || dy) {
      for (const item of items) {
        item.x += dx;
        item.y += dy;
      }
    }
    if (!viewBox || fixedCanvasRecovery === 'card-bounds') return;
    const [right, bottom] = viewBox;
    const cardsFit = items.every(item => item.x + item.width <= right && item.y + item.height <= bottom);
    const framesFit = boundaries.every(boundary => asArray(boundary.wraps).every(id => {
      const item = byId.get(id);
      const padding = boundaryInsets(boundary.pad, composedTitle);
      return !item || (item.x + item.width + padding.side <= right && item.y + item.height + padding.bottom <= bottom);
    }));
    if (!fixedCanvasRecovery && cardsFit && framesFit) return;
  }

  // Let each inferred box follow the nearest anchor along the relationship
  // graph. A disconnected box keeps its inferred location.
  const neighbors = new Map(items.map((item) => [item, []]));
  for (const edge of connections) {
    const from = byId.get(edge?.from);
    const to = byId.get(edge?.to);
    if (!from || !to) continue;
    neighbors.get(from).push(to);
    neighbors.get(to).push(from);
  }
  const offset = new Map(pinned.map((item) => [item, [item.pin[0] - item.x, item.pin[1] - item.y]]));
  const queue = [...pinned];
  for (const item of queue) {
    for (const other of neighbors.get(item)) {
      if (offset.has(other)) continue;
      offset.set(other, offset.get(item));
      queue.push(other);
    }
  }

  const clearance = 24;
  const canvasInsets = new Map();
  if (viewBox && fixedCanvasRecovery !== 'card-bounds') {
    for (const boundary of boundaries) {
      const padding = boundaryInsets(boundary.pad, composedTitle);
      for (const id of asArray(boundary.wraps)) {
        const item = byId.get(id);
        const old = canvasInsets.get(item);
        if (item) canvasInsets.set(item, {
          side: Math.max(padding.side, old?.side ?? 0),
          top: Math.max(padding.top, old?.top ?? 0),
          bottom: padding.bottom,
        });
      }
    }
  }
  const ownedGroups = new Map(items.map((item) => {
    const groups = [];
    for (let group = item.parent; group?.members; group = group.parent) groups.push(group);
    return [item, groups];
  }));
  const frames = new Map();
  const placed = new Map();
  function place(item, x, y) {
    placed.set(item, { x, y, width: item.width, height: item.height });
    for (const group of ownedGroups.get(item)) {
      const existing = frames.get(group);
      const left = Math.min(existing?.x ?? Infinity, x - group.pad);
      const top = Math.min(existing?.y ?? Infinity, y - group.topPad);
      const right = Math.max(existing ? existing.x + existing.width : -Infinity, x + item.width + group.pad);
      const bottom = Math.max(existing ? existing.y + existing.height : -Infinity, y + item.height + frameBottomReserve);
      frames.set(group, { x: left, y: top, width: right - left, height: bottom - top });
    }
  }
  for (const item of pinned) place(item, ...item.pin);

  for (const item of items) {
    if (item.pin) continue;
    const [dx, dy] = offset.get(item) ?? [0, 0];
    const groups = ownedGroups.get(item);
    const minX = groups.reduce((bound, group) => Math.max(bound, group.pad + clearance), canvasMargin);
    const minY = groups.reduce((bound, group) => Math.max(bound, group.topPad + clearance), canvasMargin);
    const x = Math.max(minX, item.x + dx);
    const y = Math.max(minY, item.y + dy);
    const blockedBy = (other, group) => ({
      left: other.x - item.width - clearance - (group?.pad ?? 0),
      right: other.x + other.width + clearance + (group?.pad ?? 0),
      top: other.y - item.height - clearance - (group ? frameBottomReserve : 0),
      bottom: other.y + other.height + clearance + (group?.topPad ?? 0),
    });
    const basic = [...placed.values(), ...authoredGeometry].map((box) => blockedBy(box));
    const obstacles = [...basic];
    for (const [group, frame] of frames) {
      if (!group.members.has(item)) obstacles.push(blockedBy(frame));
    }
    for (const group of groups) {
      const current = frames.get(group);
      for (const [other, box] of placed) {
        if (group.members.has(other)) continue;
        const excluded = blockedBy(box, group);
        if (!current) {
          obstacles.push(excluded);
          continue;
        }
        // An expanding frame can stay separate only on an axis where it is
        // separate already. If fixed members already cross the outsider, let
        // validation describe that authored conflict.
        const left = current.x + current.width <= box.x;
        const right = current.x >= box.x + box.width;
        const above = current.y + current.height <= box.y;
        const below = current.y >= box.y + box.height;
        if (!left && !right && !above && !below) continue;
        obstacles.push({
          left: left ? excluded.left : -Infinity,
          right: right ? excluded.right : Infinity,
          top: above ? excluded.top : -Infinity,
          bottom: below ? excluded.bottom : Infinity,
        });
      }
    }
    // Prefer a clear slot on the authored canvas. Retain the unbounded
    // fallback so genuinely impossible constraints still reach validation.
    // The outer bounds are those of the wrapped frame, not just the card.
    const { side, top, bottom } = fixedCanvasRecovery === 'packing' ? {
      side: Math.max(0, ...groups.map(group => group.pad)), top: 0, bottom: groups.length ? 20 : 0,
    } : canvasInsets.get(item) ?? { side: 0, top: 0, bottom: 0 };
    const maxX = viewBox ? viewBox[0] - item.width - side : Infinity;
    const maxY = viewBox ? viewBox[1] - item.height - bottom : Infinity;
    const lowerX = viewBox && fixedCanvasRecovery !== 'packing' && fixedCanvasRecovery !== 'card-bounds' ? side : minX;
    const lowerY = viewBox && fixedCanvasRecovery !== 'packing' && fixedCanvasRecovery !== 'card-bounds' ? top : minY;
    [item.x, item.y] = nearestFreePosition(x, y, lowerX, lowerY, obstacles, maxX, maxY)
      ?? nearestFreePosition(x, y, lowerX, lowerY, basic, maxX, maxY)
      ?? (viewBox ? nearestFreePosition(x, y, minX, minY, obstacles) : undefined)
      ?? (viewBox ? nearestFreePosition(x, y, minX, minY, basic) : undefined) ?? [x, y];
    place(item, item.x, item.y);
  }
}

export function automaticComponentPositions(arch, defaultSize = [defaultComponentWidth, 60], {
  fixedCanvasRecovery, balanceFanOut = false, orderFrames = false, alternateAxis = false, medianOrder = false, compactLayers = false,
} = {}) {
  const byId = new Map(asArray(arch.components).filter(Boolean).map((component, index) => {
    const [width, height] = isPoint(component.size) ? component.size : defaultSize;
    const pin = isPoint(component.pos) ? component.pos : undefined;
    return [component.id, { index, width, height, pin }];
  }));
  if ([...byId.values()].every((item) => item.pin)) {
    return new Map([...byId].map(([id, item]) => [id, item.pin]));
  }
  const boundaries = asArray(arch.boundaries).filter(Boolean);
  const root = boundaryHierarchy(boundaries, byId);
  const connections = asArray(arch.connections);
  distributeEdges(byId, connections);
  const allowParallel = !arch.meta?.viewBox && [...byId.values()].every((item) => !item.pin)
    && connections.every((edge) => !edge?.fromSide && !edge?.toSide && !edge?.via
      && !edge?.labelAt && edge?.labelDx == null && edge?.labelDy == null && edge?.labelSegment == null
      && (!edge?.route || edge.route === 'auto'));
  const viewBox = isPoint(arch.meta?.viewBox) ? arch.meta.viewBox : undefined;
  const unconstrained = allowParallel && !balanceFanOut
    && connections.every(edge => edge?.channelX === undefined && edge?.channelY === undefined);
  const orderTerminalSources = unconstrained && !boundaries.length
    && byId.size >= 24 && byId.size <= 40 && connections.length <= 64;
  const completeHierarchy = ![...byId.values()].some(item => item.hasOmittedBoundary);
  const reorder = orderFrames && unconstrained && completeHierarchy && boundaries.length > 0;
  idealPositions(root, { allowParallel, viewBox, balanceFanOut, orderTerminalSources, orderFrames: reorder, alternateAxis, medianOrder, compactLayers,
    balanceRegions: unconstrained && boundaries.length > 1 && completeHierarchy,
    relocatesLabels: (arch.qualityProfile ?? arch.meta?.quality_profile) === 'showcase' });
  avoidPinnedComponents(byId, connections, boundaries, viewBox, Boolean(arch.meta?.quality_profile),
    viewBox && fixedCanvasRecovery);
  return new Map([...byId].map(([id, item]) => [id, item.pin ?? [item.x, item.y]]));
}
