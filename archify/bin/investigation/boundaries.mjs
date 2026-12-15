import { tokens } from './repository-index.mjs';

// Cross-service calls can be buried inside very large handlers. Collect a
// second, role-diverse set of call sites independently of body ranking.
// A receiver name is a search hint, never a verified endpoint.
export function boundaries(index, { allowed, terms, exclude }, question) {
  const named = new Set(tokens(question));
  const selected = new Map();
  const { paths, sites } = index;
  for (const [file, line, kind, literal] of sites) {
    if (!allowed[file] || kind !== 'boundary') continue;
    const path = paths[file].path;
    if (/mock|fake|metric|test|generated|vendor|_gen\./i.test(path) || tokens(path).some(t => exclude.has(t))) continue;
    const [receiver, method] = literal.split('.');
    const role = tokens(receiver).find(t => terms.has(t) && t !== 'client');
    const component = tokens(path).find(t => named.has(t));
    if (!role && !component) continue;
    const words = tokens(method);
    const score = words.filter(t => terms.has(t)).length + (role ? 2 : 0) + (component ? 2 : 0)
      + Number(/^(?:add|create|update|poll|start|complete|record|send|save|execute|write|publish|post)/i.test(method));
    const key = (component ?? path) + ':' + (role ?? receiver);
    if (!selected.has(key)) selected.set(key, []);
    selected.get(key).push({ file, line, score });
  }
  const matches = [];
  for (const group of selected.values()) {
    group.sort((a, b) => b.score - a.score);
    for (const [i, hit] of group.slice(0, 6).entries()) matches.push({ ...hit, score: hit.score - i / 2 });
  }
  return matches.sort((a, b) => b.score - a.score).slice(0, 24);
}
