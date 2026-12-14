// Node only. The upstream .js bundle is UMD inside our type:module package.
// Give it private CommonJS bindings so it never installs ELK on globalThis.
import { readFileSync } from 'node:fs';
import { compileFunction } from 'node:vm';
import { createHash } from 'node:crypto';
import { connectorPath } from '../shared/connector-style.mjs';
import {
  DESKTOP_READABILITY_VIEWPORT, DECLARED_WIDE_REFERENCE_BODY_HORIZONTAL_PX,
  DECLARED_WIDE_REFERENCE_DIAGRAM_HORIZONTAL_PX,
} from '../shared/desktop-readability.mjs';
import { normalizeRoutePoints } from '../shared/geometry.mjs';
import { connectionLabelBoxAt } from './routing.mjs';
import { layout } from './architecture-boundaries.mjs';

const source = readFileSync(new URL('../../modules/layout/vendor/elk.bundled.js', import.meta.url));
if (createHash('sha256').update(source).digest('hex') !== 'cbf61b0182e9085d36dcd5b392f57cc816273169ac40bde80b52b808444c5cf8') {
  throw new Error('Unexpected elkjs 0.11.0 bundle checksum');
}
const bundle = { exports: {} };
compileFunction(source.toString(), ['module', 'exports'], { filename: 'elk.bundled.js' })(bundle, bundle.exports);
const elk = new bundle.exports();

function graphFor(arch, sized, direction) {
  const options = {
    'elk.algorithm': 'layered',
    'elk.direction': direction,
    'elk.edgeRouting': 'ORTHOGONAL',
    'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
    'elk.layered.layering.strategy': 'NETWORK_SIMPLEX',
    'elk.layered.crossingMinimization.strategy': 'LAYER_SWEEP',
    'elk.layered.nodePlacement.strategy': 'BRANDES_KOEPF',
    'elk.layered.mergeEdges': 'false',
    'elk.layered.mergeHierarchyEdges': 'false',
    'elk.layered.spacing.nodeNodeBetweenLayers': '64',
    'elk.spacing.nodeNode': '40',
    'elk.spacing.edgeNode': '20',
    'elk.spacing.edgeEdge': '14',
    'elk.padding': '[top=48,left=40,bottom=40,right=40]',
  };
  const root = { id: 'root', children: [], layoutOptions: options };
  const groups = (arch.boundaries ?? []).map(({ wraps }, i) => ({
    members: new Set(wraps), node: { id: 'g' + i, children: [], layoutOptions: options },
  })).sort((a, b) => a.members.size - b.members.size);
  // Nest by containment, independent of declaration order. Overlapping
  // non-nested scopes still get their original Archify enclosure checks.
  for (const { members, node } of groups) {
    const parent = groups.find(g => g.members.size > members.size && [...members].every(id => g.members.has(id)));
    (parent?.node ?? root).children.push(node);
  }
  const ids = new Map();
  sized.forEach(([component, [width, height]], i) => {
    const id = 'n' + i;
    ids.set(component.id, id);
    const parent = groups.find(g => g.members.has(component.id));
    (parent?.node ?? root).children.push({ id, width, height });
  });
  root.edges = (arch.connections ?? []).map((edge, i) => {
    const { width, height } = edge.label ? connectionLabelBoxAt(edge, [0, 0]) : {};
    return {
      id: 'e' + i, sources: [ids.get(edge.from)], targets: [ids.get(edge.to)],
      labels: edge.label ? [{ text: edge.label, width, height }] : [],
    };
  });
  return root;
}

function readLayout(root, arch, sized, full) {
  const positions = new Map();
  const offsets = new Map();
  function walk(node, x, y) {
    offsets.set(node.id, [x, y]);
    if (node.id.startsWith('n')) positions.set(sized[Number(node.id.slice(1))][0].id, [x, y]);
    for (const child of node.children ?? []) walk(child, x + child.x, y + child.y);
  }
  walk(root, 0, 0);
  if (!full) return { positions };
  const routes = new Map();
  for (const edge of root.edges) {
    const [x, y] = offsets.get(edge.container ?? root.id);
    if (edge.sections?.length !== 1) throw new Error('Expected one ELK section per binary edge');
    const [section] = edge.sections;
    const points = normalizeRoutePoints([section.startPoint, ...(section.bendPoints ?? []), section.endPoint]
      .map(point => [point.x + x, point.y + y]));
    const label = edge.labels?.[0];
    const labelAt = label && [x + label.x + label.width / 2, y + label.y + 10];
    routes.set(arch.connections[Number(edge.id.slice(1))], { points, d: connectorPath(points), labelAt });
  }
  const pathFor = edge => routes.get(edge);
  function connectionEndpointSide(edge, endpoint) {
    const { points } = pathFor(edge);
    const [[x, y], [u, v]] = endpoint === 'source' ? points : points.slice(-2).reverse();
    return x === u ? (y < v ? 'bottom' : 'top') : (x < u ? 'right' : 'left');
  }
  return { positions, router: { pathFor, connectionEndpointSide } };
}

export async function layoutWithElk(arch, sized, full) {
  const right = await elk.layout(graphFor(arch, sized, 'RIGHT'));
  const down = await elk.layout(graphFor(arch, sized, 'DOWN'));
  const width = DESKTOP_READABILITY_VIEWPORT.width - DECLARED_WIDE_REFERENCE_BODY_HORIZONTAL_PX
    - DECLARED_WIDE_REFERENCE_DIAGRAM_HORIZONTAL_PX;
  // Allow a fifth of the desktop viewport for the header and viewer controls.
  const height = DESKTOP_READABILITY_VIEWPORT.height * 0.8;
  const fit = graph => Math.min(width / graph.width, height / (graph.height + layout.legendH));
  return readLayout(fit(right) >= fit(down) ? right : down, arch, sized, full);
}
