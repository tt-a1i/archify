import { buildModuleGraph } from '../../modules/code-analysis/graphs/module.mjs';
import { architectureBrief } from '../../modules/code-analysis/lib/architecture-brief.mjs';
import { splitRequest, testSupport } from './architecture-query.mjs';
import { tokens } from './repository-index.mjs';

const startup = /(?:^|\/)(?:main|server|start|service|app|asgi|wsgi|run|worker|bootstrap|fx|routes|urls|routing|settings|config|dockerfile|docker-compose[^/]*)(?:\.[^/]+)?$/i;
const wiring = [
  ['startup', /\b(?:func main|def main|exec |listenAndServe|listen\(|startServer|startService|NewServer|createServer|serve\(|RunServer|start\(|application\s*=|command:)/i],
  ['registration', /\b(?:register\w*|subscribe|addRoute|HandleFunc|urlpatterns|router\.|include_router|provide|invoke)\s*[(=]/i],
  ['store', /\b(?:\w*(?:Store|Repository|Database|Persistence|Storage)|redis|postgres|mysql|mongodb|sqlite|elasticsearch)\b/i],
  ['queue', /\b(?:\w*(?:Queue|Broker|Producer|Subscriber|Publisher)|kafka|nats|rabbitmq|celery|enqueue|publish|dispatch)\b/i],
  ['configuration', /\b(?:settings\.|config\.|getenv\(|process\.env|os\.environ|\w*_(?:HOST|PORT|URL|ENDPOINT|ENABLED|DIR|ROOT)\b)/i],
];

// Use the same static graph and entry selection as Code Analysis. Paths
// are Git keys; scope is applied to both ends before graph construction.
export function breadth(index, search, session) {
  const { paths, docs } = index;
  const { allowed, ranked, scores, terms, exclude } = search;
  // The overview already chose a representative multi-service deployment.
  const alternative = path => search.compose && /compose.*ya?ml$/i.test(path) && path !== search.compose;
  const loc = new Uint32Array(paths.length);
  const relevance = new Float64Array(paths.length);
  for (const [id, d] of docs.entries()) {
    loc[d.file] = Math.max(loc[d.file], d.end);
    relevance[d.file] = Math.max(relevance[d.file], scores[id]);
  }
  const files = paths.flatMap(({ path }, i) => allowed[i] && !(search.natural && (testSupport.test(path) || alternative(path)))
    && !/\.(md|txt|csv|jsonl?)$|(?:^|\/)(?:tests?|testing|mocks?)(?:\/|$)/i.test(path) ? [{ path, loc: loc[i] }] : []);
  const imports = index.imports.filter(([from, , to]) => allowed[from] && allowed[to]);
  // The graph stores only a few examples per dependency. Prefer an
  // actual import near the selected code to the first alphabetical file.
  if (search.natural) {
    const priority = new Float32Array(paths.length);
    for (const [i, id] of ranked.entries()) priority[docs[id].file] ||= 1 / (i + 1);
    const score = ([from, , to]) => priority[from] + priority[to];
    imports.sort((a, b) => score(b) - score(a));
  }
  const links = imports.map(([from, line, to]) => ({ from: paths[from].path, to: paths[to].path, line, resolved: true, kind: 'import' }));
  const graph = buildModuleGraph({ files, imports: links, repository: { language: 'mixed' } });
  const brief = architectureBrief({ graph, findings: [], overview: { findings: [], priorities: [] } });
  const primary = new Set(brief.hotspots.map(m => m.id));
  const named = new Set(tokens(splitRequest(session.question)[0]));
  // Some languages have source windows but no resolved imports. Keep
  // ranked modules visible without presenting a lexical link as an edge.
  const relevanceByModule = new Map();
  if (search.focused || search.natural) for (const [i, id] of ranked.entries()) {
    const { path } = paths[docs[id].file];
    const key = graph.fileModules[path];
    if (!key || relevanceByModule.has(key)) continue;
    const score = (search.focused ? 100 : 30) / (i + 1) + (search.natural ? 12 : 0);
    relevanceByModule.set(key, { score, path });
  }
  const weight = m => {
    const words = tokens(m.label);
    const match = words.reduce((sum, t) => sum + (named.has(t) ? 12 : terms.has(t) ? 4 : 0), 0);
    const utility = search.natural && !match && /(?:^|\/)(?:logs?|loggers?|metrics?|utils?|helpers?|constants?|tracing|telemetry)(?:\/|$)/i.test(m.label);
    return (relevanceByModule.get(m.id)?.score ?? 0) + (words.some(t => exclude.has(t)) ? -100 : 0)
      + (primary.has(m.id) ? 10 : 0) + Math.log2(1 + m.fanIn + m.fanOut) + match - (utility ? 20 : 0);
  };
  const modules = graph.modules.filter(m => m.fanIn + m.fanOut || m.entry.some(p => startup.test(p))
    || (search.natural && relevanceByModule.size ? relevanceByModule.has(m.id) : graph.modules.length < 12))
    .sort((a, b) => weight(b) - weight(a)).slice(0, search.focused ? 5 : 12);
  const labels = new Map(modules.map(m => [m.id, m.label]));
  const entryName = /(?:^|\/)(?:index|__init__|main|cli|app|mod|lib|server)(?:\.[^/]+)?$/i;
  const imported = new Set(links.map(l => l.to));
  const subsystems = modules.map(m => {
    const match = search.natural && relevanceByModule.get(m.id);
    const namedEntry = m.entry.find(p => entryName.test(p));
    const entry = namedEntry && match && match.path !== namedEntry && !imported.has(match.path) && !entryName.test(match.path)
      ? [namedEntry]
      : match ? [match.path] : m.entry.slice(0, 2);
    return { name: m.label, files: m.files, entry };
  });
  const edges = graph.edges.filter(e => labels.has(e.from) && labels.has(e.to)).sort((a, b) => b.weight - a.weight).slice(0, search.focused ? 3 : 10);
  const ids = new Map(paths.map((file, i) => [file.path, i]));
  // A focused request already gets a separate assembly scan. Keep the
  // actual imports and spend the remaining space on implementation code.
  const importsOnly = search.focused && search.subjects;
  const candidates = new Set(importsOnly ? [] : [...ranked.map(id => docs[id].file), ...modules.flatMap(m => m.entry.map(p => ids.get(p)))]);
  for (const edge of edges) candidates.add(ids.get(edge.evidence[0].file));
  const related = [], supplemental = [];
  const plan = { subsystems, totalSubsystems: brief.modules, dependencies: [], wiring: [] };
  const result = { candidates, plan, gather, related };
  if (importsOnly) return result;
  const starts = [...loc.keys()].filter(i => allowed[i] && startup.test(paths[i].path) && !/test|fixture|mock|devcontainer/i.test(paths[i].path));
  starts.sort((a, b) => relevance[b] - relevance[a]);
  for (const i of starts.slice(0, 100)) candidates.add(i);
  // Include deployment manifests, entry scripts and subsystem documentation
  // even when no function bearing the subsystem name exists.
  for (const [file, { path }] of paths.entries()) {
    if (!allowed[file] || alternative(path) || /test|fixture|mock|devcontainer|generated|_gen\./i.test(path) || tokens(path).some(t => exclude.has(t))) continue;
    const parent = path.split('/').slice(0, -1).join('/');
    const direct = modules.some(m => m.path === parent);
    const script = /\/run$/.test(path) && !/\/init-/.test(path);
    const config = /(?:settings|config)\/(?:__init__|custom)\.py$/i.test(path);
    const adapter = /(?:queue|storage|database|broker|adapter|client|publisher|consumer|ownership|repository|backend|connection|provider)/i.test(path)
      && labels.has(graph.fileModules[path]) && relevance[file] > 0;
    if (!direct && !script && !config && !adapter) continue;
    const doc = /\/README\.md$/i.test(path);
    if (!adapter && !doc && !script && !config && !/(?:^|\/)(?:fx|client|server|main|factory|db|routes|urls|asgi|interfaces|\w+_interfaces|docker-compose[^/]*)\./i.test(path)) continue;
    if (adapter && !direct && !candidates.has(file)) continue;
    candidates.add(file);
    supplemental.push({ file, doc, script, config });
  }
  return result;

  function gather(blobs, budget, admit) {
    function linesOf(file) {
      const blob = blobs.get(paths[file].oid);
      return blob.lines ??= blob.content.replace(/(?:\r\n|\r|\n)$/, '').split(/\r\n?|\n/);
    }
    const covered = new Map();
    function cite(file, i, radius) {
      const lines = linesOf(file);
      const line = Math.max(1, i + 1 - radius), end = Math.min(lines.length, i + 1 + radius);
      if (!lines[i]?.trim()) return;
      const e = { id: 'E' + (session.evidence.length + 1), path: paths[file].path, line, end_line: end, text: lines.slice(line - 1, end).join('\n') };
      const cost = Buffer.byteLength(JSON.stringify(e)) + 1;
      if (cost > budget || !admit(e)) return;
      budget -= cost;
      session.evidence.push(e);
      for (let n = line; n <= end; n++) covered.set(file + ':' + n, e.id);
      return e.id;
    }
    for (const edge of edges) {
      const { file, line } = edge.evidence[0];
      const evidence = cite(ids.get(file), line - 1, 0);
      if (evidence) plan.dependencies.push({ from: labels.get(edge.from), to: labels.get(edge.to), imports: edge.weight, evidence });
    }
    if (importsOnly) return budget;
    const pools = new Map(wiring.map(([kind]) => [kind, []]));
    for (const file of candidates) {
      const path = paths[file].path;
      // The component plan already includes these launch scripts and
      // the selected manifest. Save the wiring windows for other files.
      if (search.crossings && (path === search.compose || /\/(?:run|entrypoint(?:\.sh)?)$/.test(path))) continue;
      if (search.natural && (testSupport.test(path) || /[/_.-](?:components?|stories|assets|static)\//i.test(path))) continue;
      if (alternative(path) || /mock|fixture|test|devcontainer|generated|_gen\.|\.(md|txt)$/i.test(path) || tokens(path).some(t => exclude.has(t))) continue;
      const base = (labels.has(graph.fileModules[path]) ? 3 : 0) + (startup.test(path) ? 4 : 0) + Math.log2(1 + relevance[file]);
      for (const [i, row] of linesOf(file).entries()) {
        if (row.length > 500 || /^\s*(?:#|\/\/|import |from )/.test(row)) continue;
        for (const [kind, pattern] of wiring) {
          if (!pattern.test(row)) continue;
          const score = base + new Set(tokens(row).filter(t => terms.has(t))).size * 2
            + (/\b(?:new|provide|create|init|register|start)\w*\(/i.test(row) ? 3 : 0);
          pools.get(kind).push({ file, i, score, kind });
          break;
        }
      }
    }
    // Round-robin across wiring roles, one site per file and role.
    const queues = [];
    for (const pool of pools.values()) {
      const used = new Set();
      queues.push(pool.sort((a, b) => b.score - a.score).filter(hit => {
        if (used.has(hit.file)) return false;
        used.add(hit.file);
        return true;
      }));
    }
    for (let k = 0; k < 10 && budget > 150; k++) {
      for (const queue of queues) {
        const hit = queue[k];
        if (!hit) continue;
        const { kind, file, i } = hit;
        const evidence = covered.get(file + ':' + (i + 1)) ?? cite(file, i, 6);
        if (evidence) plan.wiring.push({ kind, evidence, line: i + 1 });
      }
    }
    // Resolve the other end of startup and configuration handoffs in
    // the same follow-up as uncovered registration sites.
    const leads = [];
    const hints = new Set(session.hints?.all.map(s => s.toLowerCase()));
    for (const { file, doc, script, config } of supplemental) {
      const path = paths[file].path;
      const lines = linesOf(file);
      if (doc || script) {
        leads.push({ file, i: 0, score: doc ? 15 : 11, kind: doc ? 'module notes' : 'launch script' });
        continue;
      }
      let last = -40;
      for (const [i, row] of lines.entries()) {
        if (row.length > 500 || /^\s*(?:#|\/\/|import |from )/.test(row)) continue;
        const words = new Set(tokens(row));
        const matches = [...words].filter(t => terms.has(t));
        const exact = matches.some(t => hints.has(t));
        if (!exact && (!matches.length || !wiring.some(([, pattern]) => pattern.test(row)))) continue;
        const score = matches.length + (exact ? 6 : 0) + (config ? 4 : 0) + (startup.test(path) ? 2 : 0)
          + (/\b(?:new|register|create|initialize|connect|bind|start)\w*\(/i.test(row) ? 2 : 0);
        const hit = { file, i, score, kind: config ? 'configuration' : 'subsystem wiring' };
        if (i - last > 30) leads.push(hit);
        else if (score > leads.at(-1).score) leads[leads.length - 1] = hit;
        last = leads.at(-1).i;
      }
    }
    const counts = new Map();
    for (const hit of leads.sort((a, b) => b.score - a.score)) {
      const group = /docker-compose/.test(paths[hit.file].path) ? 'compose' : hit.file;
      const count = counts.get(group) ?? 0;
      hit.score -= count * 2;
      counts.set(group, count + 1);
    }
    for (const { file, i, kind } of leads.sort((a, b) => b.score - a.score).slice(0, 24)) {
      const end = Math.min(linesOf(file).length, i + (i ? 27 : 45));
      related.push({ reason: kind, expand: paths[file].path + ':' + Math.max(1, i - 15) + '-' + end });
    }
    return budget;
  }
}
