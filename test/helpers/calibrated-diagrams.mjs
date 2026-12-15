import { textUnits } from '../../archify/renderers/shared/utils.mjs';
import { seededDiagram } from './seeded-diagrams.mjs';

const fields = {
  architecture: ['components', 'connections'], lifecycle: ['states', 'transitions'],
  sequence: ['participants', 'messages'], workflow: ['nodes', 'edges'], erd: ['entities', 'relationships'],
  class: ['types', 'relationships'], dataflow: ['nodes', 'flows'], timeline: ['events'], waterfall: ['spans'], tree: ['nodes'],
};

// Retain numeric marginals and joint size/degree observations only. No
// authored strings, IDs, adjacency, timestamps or coordinates are sampled.
export function fitDiagrams(diagrams) {
  const model = {};
  for (const diagram of diagrams) {
    const type = diagram.diagram_type;
    const [vertices, links] = fields[type];
    const nodes = diagram[vertices], edges = diagram[links] ?? [];
    const group = model[type] ??= { shapes: [], titles: [], details: [], labels: [], notes: [], attributes: [] };
    const degrees = nodes.map(n => [edges.filter(e => e.from === n.id).length, edges.filter(e => e.to === n.id).length]);
    if (degrees.reduce((total, [a, b]) => total + a + b, 0) !== 2 * edges.length) {
      throw new Error('Calibration needs resolved endpoints');
    }
    group.shapes.push({ degrees: degrees.sort(([a, b], [c, d]) => c + d - a - b),
      spine: diagram.mainPath?.length, boundaries: diagram.boundaries?.length, segments: diagram.segments?.length,
      occupancy: diagram.stages?.map((_, i) => nodes.filter(n => n.stage === i).length),
      lanes: diagram.lanes?.length, domains: new Set(nodes.map(n => n.tag).filter(Boolean)).size });
    for (const n of nodes) {
      group.titles.push(textUnits(n.label ?? n.title ?? n.name));
      group.details.push(textUnits(n.sublabel ?? n.detail));
      if (n.attributes) group.attributes.push(n.attributes.length);
    }
    for (const e of edges) {
      group.labels.push(textUnits(e.label));
      group.notes.push(textUnits(e.note));
    }
  }
  return model;
}

// Match directed stubs with a bounded search. Prefer simple links, but
// allow repeated messages and keep the lifecycle spine connected.
function wire(degrees, spine, type, random) {
  let best, min = Infinity;
  for (let trial = 0; trial < 24; trial++) {
    const remaining = degrees.map(pair => [...pair]);
    const links = [];
    let penalty = 0;
    function add(a, b) {
      remaining[a][0]--;
      remaining[b][1]--;
      links.push([a, b]);
    }
    for (let i = 1; i < spine; i++) add(i - 1, i);
    while (remaining.some(([out]) => out > 0)) {
      const pick = scores => scores.indexOf(Math.max(...scores));
      const a = pick(remaining.map(([out]) => out + random(100) / 100));
      const costs = remaining.map(([, incoming], b) => {
        if (!incoming) return Infinity;
        const loop = a === b ? (type === 'lifecycle' || type === 'sequence' ? 1 : 100) : 0;
        return loop + (type !== 'sequence' && links.some(([x, y]) => a === x && b === y) ? 10 : 0);
      });
      const b = pick(remaining.map(([, n], i) => n + random(200) / 100 - costs[i] * 100));
      penalty += costs[b];
      add(a, b);
    }
    if (penalty < min) { best = links; min = penalty; }
    if (!penalty) break;
  }
  return best;
}

// For a mix-weighted comparison, use seeds 0..k * shapes.length - 1
// for each represented type. Unrepresented types retain stress coverage
// but should not be included in the calibrated rate.
export function calibratedDiagram(model, type, seed) {
  const group = model[type];
  if (!group) return seededDiagram(type, seed);
  let state = (seed + 1) ^ 0x40fa72;
  const random = n => Math.floor(((state = (Math.imul(1664525, state) + 1013904223) >>> 0) / 2 ** 32) * n);
  const pick = a => a[random(a.length)];
  function copy(length) {
    if (!length) return undefined;
    const word = pick(['查询库存记录', 'IndexWorker', 'Order_API.', '保存凭据', '订单服务']);
    const count = Math.floor(length / textUnits(word));
    const rest = length - count * textUnits(word);
    return word.repeat(count) + '处理请求数据'.slice(0, Math.floor(rest / 2)) + (rest % 2 ? 'X' : '');
  }
  const shape = group.shapes[seed % group.shapes.length];
  const d = seededDiagram(type, 200 + seed);
  const [vertices, links] = fields[type];
  const degrees = shape.degrees.map(pair => [...pair]);
  const spine = type === 'lifecycle' ? shape.spine : 0;
  if (spine) {
    const path = [];
    for (let i = 0; i < spine; i++) {
      const index = degrees.findIndex(([a, b]) => (i === spine - 1 || a) && (!i || b)
        && (i || degrees.filter(([x, y]) => x && y).length - Number(Boolean(b)) >= spine - 2));
      if (index < 0) throw new Error('infeasible lifecycle degree sample');
      path.push(...degrees.splice(index, 1));
    }
    degrees.unshift(...path);
  }
  const count = degrees.length;
  const stages = shape.occupancy?.flatMap((size, i) => Array(size).fill(i));
  if (stages) d.stages = shape.occupancy.map((_, i) => ({ label: 'Stage ' + i }));
  const nodes = degrees.map((_, i) => {
    const base = d[vertices][i % d[vertices].length];
    const id = 'n' + i, label = copy(pick(group.titles)), sublabel = copy(pick(group.details));
    const node = { ...base, id, label, sublabel };
    if (type === 'timeline') return { id, title: label, detail: sublabel, lane: 'g0', at: new Date(Date.UTC(2025, 0, i + 1)).toISOString() };
    if (type === 'waterfall') return { id, name: label, detail: sublabel, start: i * 10, duration: i ? 8 : count * 10, ...(i && { parent: 'n0' }) };
    if (type === 'workflow') Object.assign(node, { lane: 'g' + i % shape.lanes, col: Math.floor(i / shape.lanes) });
    if (type === 'dataflow') node.stage = stages[i];
    if (type === 'lifecycle') return { id, label, sublabel, type: i === 0 ? 'start' : i < spine ? 'active' : 'failure' };
    if (type === 'erd') {
      node.attributes = Array.from({ length: pick(group.attributes) }, (_, j) => ({ name: 'field_' + j, type: 'int' }));
      node.tag = shape.domains ? 'Domain ' + Math.floor(i * shape.domains / count) : undefined;
    }
    return node;
  });
  d[vertices] = nodes;
  if (d.lanes) d.lanes = Array.from({ length: shape.lanes }, (_, i) => ({ id: 'g' + i, label: 'Lane ' + i }));
  for (const field of ['boundaries', 'phases', 'groups', 'segments', 'activations']) delete d[field];
  if (shape.boundaries) d.boundaries = Array.from({ length: shape.boundaries }, (_, i) => ({
    kind: 'region', label: 'Zone ' + i, wraps: nodes.slice(Math.floor(count * i / shape.boundaries),
      Math.floor(count * (i + 1) / shape.boundaries)).map(n => n.id),
  }));
  if (spine) d.mainPath = nodes.slice(0, spine).map(n => n.id);
  if (!links) return d;
  d[links] = wire(degrees, spine, type, random).map(([a, b], i) => ({
    id: 'e' + i, from: nodes[a].id, to: nodes[b].id, label: copy(pick(group.labels)),
    ...(type === 'erd' && { fromCardinality: 'many', toCardinality: 'one' }),
    ...(type === 'class' && { kind: 'association' }),
    ...(type === 'sequence' && { y: 170 + i * 58 }),
    ...(['sequence', 'lifecycle'].includes(type) && { note: copy(pick(group.notes)) }),
  }));
  if (shape.segments) {
    const cut = i => Math.floor(i * d.messages.length / shape.segments) * 58;
    d.segments = Array.from({ length: shape.segments }, (_, i) => ({
      from: 110 + cut(i), to: 100 + cut(i + 1), label: 'Phase ' + i,
    }));
  }
  return d;
}

// A second independent stream preserves the graph and every optional
// field. Stress one in ten populated fields beyond its empirical tail.
export function tailDiagram(model, type, seed) {
  const diagram = calibratedDiagram(model, type, seed);
  const [vertices, links] = fields[type];
  let state = (seed + 1) ^ 0x12bdf5;
  const random = n => Math.floor(((state = (Math.imul(1664525, state) + 1013904223) >>> 0) / 2 ** 32) * n);
  function stress(items, key, role) {
    const observed = model[type][role].filter(Boolean).sort((a, b) => a - b);
    if (!observed.length) return;
    const p99 = observed[Math.ceil(observed.length * 0.99) - 1];
    for (const item of items) {
      if (!item[key] || random(10)) continue;
      const length = p99 + random(p99 + 1);
      const word = random(2) ? 'reconciliation' : '处理OrderID';
      const units = textUnits(word);
      item[key] = word.repeat(Math.floor(length / units)) + 'x'.repeat(length % units);
    }
  }
  stress(diagram[vertices], type === 'timeline' ? 'title' : type === 'waterfall' ? 'name' : 'label', 'titles');
  stress(diagram[vertices], ['timeline', 'waterfall'].includes(type) ? 'detail' : 'sublabel', 'details');
  if (links) {
    stress(diagram[links], 'label', 'labels');
    stress(diagram[links], 'note', 'notes');
  }
  return diagram;
}
