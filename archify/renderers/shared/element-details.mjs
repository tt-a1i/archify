import { NODE_COLLECTIONS } from './node-collections.mjs';
import { RELATIONSHIP_COLLECTIONS } from './diagram-semantics.mjs';
import { esc } from './utils.mjs';

export function claimText(item) {
  return [item.label ?? item.title ?? item.name, item.condition, item.note, item.detail].filter(Boolean).join(' — ');
}

// Match only the renderer's semantic hooks. Labels need not be unique and
// parallel relationships need not have authored IDs.
export function withElementDetails(svg, type, diagram) {
  if (!diagram) return svg;
  const nodes = new Map(), edges = new Map(), descriptions = [];
  for (const node of diagram[NODE_COLLECTIONS[type]] ?? []) {
    if (!node.detail) continue;
    nodes.set(node.id, node.detail);
    descriptions.push(node.id + ' · ' + claimText(node));
  }
  for (const [index, edge] of (diagram[RELATIONSHIP_COLLECTIONS[type]] ?? []).entries()) {
    if (!edge.detail) continue;
    edges.set(String(index), edge.detail);
    descriptions.push((edge.id ?? '#' + (index + 1)) + ' · ' + edge.from + ' → ' + edge.to + ' · ' + claimText(edge));
  }
  if (!descriptions.length) return svg;
  return svg.replace(/<[^<>]*? (data-(node-id|edge-key)="([^"]+)")[^<>]*>/g, (tag, hook, key, id) => {
    const node = key === 'node-id';
    const value = node ? nodes.get(id) : edges.get(tag.match(/ data-edge-authored-index="(\d+)"/)?.[1] ?? id);
    if (!value) return tag;
    const escaped = esc(value).replaceAll('\r', '&#13;').replaceAll('\n', '&#10;');
    return tag.replace(hook, () => `${hook} data-${node ? 'node' : 'edge'}-detail="${escaped}"`);
  }).replace('</desc>', () => '\n' + esc(descriptions.join('\n')) + '</desc>');
}
