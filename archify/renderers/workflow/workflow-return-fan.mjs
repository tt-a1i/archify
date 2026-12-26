import { anchor, hasAuthoredLabelPlacement } from '../shared/geometry.mjs';
import {
  automaticNodeWidth, HARD_ROUTE_RHYTHM, MAXIMUM_AUTOMATIC_NODE_WIDTH_PX, stableCompare,
  withWorkflowCaptions, workflowEdgeStrokeWidth,
} from './workflow-layout.mjs';
import { hasAuthoredRouteAssertions } from './workflow-pins.mjs';

// Two returns from the last lane to successive stages can be nested below
// the source. The inner path leaves first, while the longer one wraps around
// it. Keep authored indexes across canonical sorting and text-sizing clones.
export function returnFans(workflow, relationships) {
  const affected = new Set(relationships.flatMap(edge => [edge.from, edge.to]));
  // The reported crossing can be one link downstream of a blocked return.
  const endpoints = new Set(affected);
  for (const { from, to } of workflow.edges) {
    if (endpoints.has(from)) affected.add(to);
    if (endpoints.has(to)) affected.add(from);
  }
  const nodes = new Map(workflow.nodes.map(node => [node.id, node]));
  const exits = new Map();
  for (const [index, edge] of workflow.edges.entries()) {
    const source = nodes.get(edge.from);
    if (source.lane !== workflow.lanes.at(-1).id) continue;
    if (!exits.has(source)) exits.set(source, []);
    exits.get(source).push({ edge, index, target: nodes.get(edge.to) });
  }
  const fans = [];
  for (const [source, pair] of exits) {
    if (pair.length !== 2 || (!affected.has(source.id) && !pair.some(({ target }) => affected.has(target.id)))
      || pair.some(({ edge }) => hasAuthoredRouteAssertions(edge) || hasAuthoredLabelPlacement(edge)
        || edge.bias !== undefined)) continue;
    const distance = target => Math.abs(source.col - target.col);
    const [near, far] = pair.sort((a, b) => distance(a.target) - distance(b.target));
    if (near.target.lane === source.lane || near.target.lane !== far.target.lane
      || (source.col - near.target.col) * (near.target.col - far.target.col) <= 0) continue;
    fans.push({
      source, near: near.target, far: far.target, order: [near.index, far.index],
      side: source.col > near.target.col ? 'left' : 'right',
    });
  }
  return fans.sort((a, b) => stableCompare(a.source.id, b.source.id)).slice(0, 2);
}

// Use the same allowance inside a width probe and across ranked plans.
export function withinTitleRoutingBudget(wide, compact) {
  return wide.bends <= compact.bends + 1 && wide.length <= compact.length * 1.1;
}

// A different return order can free the direct approach for a third edge.
// Require an improvement across the whole diagram before replacing a valid plan.
export function shorterWorkflowPlan(original, candidate,
  { straighten = false, preserveTitle = false, separateTracks = false } = {}) {
  function totals(edges) {
    let bends = 0, maxBends = 0, length = 0, direct = 0;
    for (const { points } of edges) {
      if (points.length === 2) direct++;
      bends += points.length - 2;
      maxBends = Math.max(maxBends, points.length - 2);
      for (let i = 1; i < points.length; i++) {
        length += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
      }
    }
    return { bends, maxBends, length, direct };
  }
  const before = totals(original);
  const after = totals(candidate);
  if (after.maxBends > before.maxBends) return false;
  // Removing a crowded track earns no extra bends. Only a simpler
  // route can spend the usual length allowance.
  if (separateTracks) return after.bends < before.bends
    ? withinTitleRoutingBudget(after, before)
    : after.bends === before.bends && after.length <= before.length;
  if (after.bends >= before.bends) return false;
  if (preserveTitle && withinTitleRoutingBudget(before, after)) return false;
  return straighten
    ? after.direct > before.direct && after.length < before.length
    : after.maxBends < before.maxBends && after.length <= before.length;
}

// A branch across intervening columns may need both bottom ports before
// a later arrival closes its only path around a vertical link.
export function blockedReturnBranch(workflow, { near }, diagnostics) {
  for (const { subject, evidence } of diagnostics) {
    for (const index of [subject?.index, evidence?.otherRelationship?.index]) {
      const edge = workflow.edges[index];
      if (edge?.from !== near.id || hasAuthoredRouteAssertions(edge)) continue;
      const target = workflow.nodes.find(node => node.id === edge.to);
      if (target.lane === near.lane && Math.abs(target.col - near.col) > 1) return index;
    }
  }
}

// The nearer stage may need a bottom exit past a box in the same column.
// Leave a corner gutter plus a clear track without resizing authored widths.
function returnFanWidths(workflow, { near }, overrides) {
  if (Number.isFinite(near.width)) return overrides;
  const lane = workflow.lanes.findIndex(({ id }) => id === near.lane);
  const below = new Set(workflow.lanes.slice(lane + 1).map(({ id }) => id));
  const widths = workflow.nodes.filter(node => node.col === near.col && below.has(node.lane))
    .map(node => node.width ?? Math.max(automaticNodeWidth(node) ?? 92, overrides?.get(node.id) ?? 0));
  const width = Math.max(...widths) + 2 * (HARD_ROUTE_RHYTHM.interior + HARD_ROUTE_RHYTHM.endpoint);
  if (width > MAXIMUM_AUTOMATIC_NODE_WIDTH_PX || width <= Math.max(automaticNodeWidth(near) ?? 92,
    overrides?.get(near.id) ?? 0)) return overrides;
  return new Map(overrides).set(near.id, width);
}

// A return can be the third arrow on a side. Keep enough usable space
// between the corner gutters for the seven-stroke-wide arrowheads, including
// on the opposite end of a straight approach that has to follow its slot.
export function sizeReturnFan({ workflow, widthOverrides }, fan) {
  const { source, near, side } = fan;
  // Fan ports look up authored indexes during router construction, before
  // validation can register captioned copies. Start the trial with those edges.
  const sizing = {
    workflow: withWorkflowCaptions(workflow),
    widthOverrides: returnFanWidths(workflow, fan, widthOverrides),
  };
  if (Number.isFinite(near.height) || near.tag) return sizing;
  const nodes = new Map(workflow.nodes.map(node => [node.id, node]));
  const arrivals = workflow.edges.filter(edge => edge.to === near.id
    && (edge.from === source.id || (edge.toSide && edge.toSide !== 'auto'
      ? edge.toSide === side
      : (nodes.get(edge.from).col - near.col) * (source.col - near.col) < 0)));
  if (arrivals.length < 3) return sizing;
  const spacing = Math.min(14, Math.max(...arrivals.map(edge => workflowEdgeStrokeWidth(edge) * 7)));
  const height = 2 * Math.ceil(16 + (arrivals.length - 1) * spacing / 2);
  if (height <= 52 || height > 68) return sizing;
  const aligned = new Set([near.id, ...arrivals.map(edge => edge.from)]);
  sizing.workflow = {
    ...sizing.workflow,
    nodes: workflow.nodes.map(node => aligned.has(node.id) && node.lane === near.lane
      && !Number.isFinite(node.height) && !node.tag ? { ...node, height } : node),
  };
  return sizing;
}

export function nestedReturnPoints(from, to, ports, side, rank, nodes) {
  const start = ports?.from ?? anchor(from, 'bottom');
  const end = ports?.to ?? anchor(to, side);
  const column = [...nodes.values()].filter(n => n.col === to.col && n.cy >= to.cy);
  const x = side === 'left'
    ? Math.min(...column.map(n => n.x)) - HARD_ROUTE_RHYTHM.interior
    : Math.max(...column.map(n => n.x + n.width)) + HARD_ROUTE_RHYTHM.interior;
  const y = start[1] + (rank + 1) * HARD_ROUTE_RHYTHM.direct;
  return [start, [start[0], y], [x, y], [x, end[1]], end];
}
