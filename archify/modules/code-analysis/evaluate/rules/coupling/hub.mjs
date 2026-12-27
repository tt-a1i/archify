import { fail } from '../../../core/index.mjs';

// coupling/hub — a module that is both widely depended on and depends widely.
// High fan-in says "stable, change carefully"; high fan-out says "fragile,
// changes elsewhere break me". Both at once is the usual shape of a module
// that has absorbed several responsibilities. Thresholds come from config.
export const code = 'coupling/hub';
export const dimension = 'coupling';
export const severity = 'warning';
export const confidence = 1.0;

export function run({ graph, config }) {
  const { fanIn: minIn = 5, fanOut: minOut = 5 } = config.rules?.coupling?.hub ?? {};
  for (const [field, value] of [['fanIn', minIn], ['fanOut', minOut]]) {
    if (!Number.isSafeInteger(value) || value < 0) {
      fail('config/threshold-invalid', 'Hub thresholds must be nonnegative integers.', {
        subject: { option: 'rules.coupling.hub.' + field },
        evidence: { value },
        supportedFixes: ['enter a nonnegative integer'],
      });
    }
  }
  const hubs = graph.modules.filter((m) => m.fanIn >= minIn && m.fanOut >= minOut);
  if (!hubs.length) return [];
  const adjacency = new Map(hubs.map((m) => [m.id, { dependents: [], dependencies: [] }]));
  for (const edge of graph.edges) {
    adjacency.get(edge.to)?.dependents.push(edge.from);
    adjacency.get(edge.from)?.dependencies.push(edge.to);
  }
  return hubs
    .sort((a, b) => (b.fanIn + b.fanOut) - (a.fanIn + a.fanOut) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((m) => ({
      code, dimension, severity, confidence,
      message: `${m.label} is a hub: ${m.fanIn} modules depend on it and it depends on ${m.fanOut}.`,
      subject: { module: m.id },
      evidence: {
        fanIn: m.fanIn, fanOut: m.fanOut, instability: m.instability,
        dependents: adjacency.get(m.id).dependents.sort(),
        dependencies: adjacency.get(m.id).dependencies.sort(),
        threshold: { fanIn: minIn, fanOut: minOut },
      },
      supportedFixes: [
        'split the module by the reasons it changes; the dependents list usually clusters',
        'move outgoing dependencies behind an interface the hub owns',
      ],
    }));
}
