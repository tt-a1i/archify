import { minimumNodeTextWidth } from '../../renderers/shared/text-fit.mjs';

export function transitionPath(nodes, edges) {
  const next = new Map(nodes.map(n => [n.id, new Set()]));
  const incoming = new Set();
  for (const { from, to } of edges) {
    next.get(from).add(to);
    incoming.add(to);
  }
  const initial = nodes.find(n => n.type === 'start') ??
    nodes.find(n => !incoming.has(n.id) && next.get(n.id).size) ?? nodes.find(n => next.get(n.id).size);
  const path = new Set();
  let longest = [];
  function visit(id) {
    path.add(id);
    if (path.size > longest.length) longest = [...path];
    for (const child of next.get(id)) {
      if (!path.has(child) && longest.length < nodes.length) visit(child);
    }
    path.delete(id);
  }
  visit(initial.id);
  return longest;
}

export function dataStages(nodes, edges, locale) {
  // Treat explicitly grouped nodes as one vertex. Peel all sources at
  // once, breaking feedback cycles deterministically in authored order.
  const group = new Map(nodes.map(n => [n.id, n.lane ?? n.id]));
  const pending = new Map([...group.values()].map(id => [id, new Set()]));
  const lanes = [...new Set(nodes.map(n => n.lane).filter(Boolean))];
  const layers = [];
  for (const { from, to } of edges) {
    if (group.get(from) !== group.get(to)) pending.get(group.get(to)).add(group.get(from));
  }
  while (pending.size) {
    let layer = [...pending.keys()].filter(id => !pending.get(id).size);
    if (!layer.length) layer = [pending.keys().next().value];
    layers.push(layer);
    for (const id of layer) {
      pending.delete(id);
      for (const dependencies of pending.values()) dependencies.delete(id);
    }
  }
  if (layers.length === 1 && layers[0].length > 1) layers.push(layers[0].splice(1));
  const count = Math.min(5, Math.max(2, layers.length));
  const stage = new Map();
  layers.forEach((layer, i) => {
    for (const key of layer) stage.set(key, Math.floor(i * count / layers.length));
  });
  const stages = Array.from({ length: count }, (_, i) => {
    const labels = lanes.filter(label => stage.get(label) === i);
    return { label: labels.join(' / ') || (locale.startsWith('zh') ? '阶段 ' : 'Stage ') + (i + 1) };
  });
  return { stages, nodes: nodes.map(({ lane, ...n }) => ({ ...n, stage: stage.get(group.get(n.id)) })), flows: edges };
}

function lineCount(text, size, width) {
  if (!text) return 0;
  let count = 1, used = 0;
  for (const part of text.split(/(?<=[\s/.?&=#_-])/u)) {
    const advance = minimumNodeTextWidth(part, size);
    if (used && used + advance > width) { count++; used = 0; }
    used += advance;
    while (used > width) { count++; used -= width; }
  }
  return count;
}

// Retain the previous schedule for pinned timelines. Numeric phase and
// activation bounds can refer to these times even when messages omit y.
function looseMessages(positions, edges) {
  let y = 180;
  return edges.map(edge => {
    const span = Math.abs(positions.get(edge.to) - positions.get(edge.from));
    const labelLines = lineCount(edge.label, 10, Math.max(1, span) * 108 - 20);
    y += Math.max(0, labelLines - 1) * 13;
    const message = { ...edge, y };
    const notes = lineCount(edge.note, 8.5, 78);
    y += notes ? 42 + notes * 13 : 36;
    return message;
  });
}

export function sequenceMessages(nodes, edges, { meta = {}, segments, activations } = {}) {
  // Partial timing remains a native schema error. Never move a supplied time.
  if (edges.some(edge => edge.y !== undefined)) return edges;
  const positions = new Map(nodes.map((n, i) => [n.id, i]));
  if (meta.column_fit === 'fixed' || meta.viewBox || activations?.length) return looseMessages(positions, edges);

  // A conservative spread pitch: the narrowest automatic canvas less the
  // outer margins, with an 86px card and 16px gutter as the lower bound.
  const width = nodes.length <= 3 ? 560 : 920;
  const lane = Math.max(86 + 16, Math.floor((width - 62 - 40) / nodes.length));
  const phases = Array.isArray(segments) ? segments.filter(s => Number.isFinite(s?.from) && Number.isFinite(s.to)) : [];
  const original = phases.length ? looseMessages(positions, edges) : null;
  const messages = [];
  let y = 180;
  for (const [i, edge] of edges.entries()) {
    const span = Math.abs(positions.get(edge.to) - positions.get(edge.from));
    // Showcase captions occupy one row even when wider than the arrow.
    if (i && minimumNodeTextWidth(edge.label, 11) + 12 > span * lane) y += 6;
    // Preserve phase membership. Clear the title above a new phase and
    // keep arrows 4px off its borders. Fall back if a pinned band is too tight.
    let latest = Infinity;
    for (const { from, to } of phases) {
      if (original[i].y < from) latest = Math.min(latest, from - 4);
      else if (original[i].y > to) y = Math.max(y, to + 4);
      else {
        y = Math.max(y, from + 20);
        latest = Math.min(latest, to - 4);
      }
    }
    if (y > latest) return original;
    messages.push({ ...edge, y });
    // Notes wrap inside one lane with 19px and 11px insets. A single
    // line needs 22px below the arrow and 22px above the next caption.
    // Retain the larger allowance for uncertain word and URL breaks.
    const lines = lineCount(edge.note, 8.5, lane - 30);
    y += lines > 1 ? 42 + lines * 13 : lines ? 44 : 30;
  }
  return messages;
}
