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

// Default lifelines are 108 px apart. Notes lose 19 px at the start
// and 11 px at the far end. Allow showcase's 13 px line advance.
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

export function sequenceMessages(nodes, edges) {
  const positions = new Map(nodes.map((n, i) => [n.id, i]));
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
