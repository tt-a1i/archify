import { testSupport } from './architecture-query.mjs';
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

// Infer component names from client calls, not the project name. A
// matching package can expose that component's contract or start-up
// code even if the author named only the operation.
const action = /^(?:add|create|update|poll|start|complete|respond|record|send|save|execute|write|publish|post|enqueue|dispatch|consume|process|push|route|connect)/i;
const adapter = /(?:client|controller|consumer|handler|manager|worker|listener|backend|publisher|executor|storage|repository|service|tasks?|views?|db)s?\./i;
const data = /(?:^|[\/_.-])(?:interfaces?|models?|schemas?|entities|types?|tables?)(?:[\/_.-]|$)/i;
const config = /(?:^|[\/_.-])(?:config(?:uration)?s?|settings|appsettings|environment)(?:[\/_.-]|$)/i;
const persistence = /(?:^|[\/_.-])(?:persistence|storage|db|repository|datastore)(?:[\/_.-]|$)/i;
const skip = /(?:^|[\/_.-])(?:metrics?|test\w*|vendor|examples?|tools?|scripts?|samples?|components|assets|migrations?|\.\w+)(?:[\/_.-]|$)/i;

export function components({ paths, sites, docs, postings, assemblyFiles }, search) {
  const { allowed, exclude, terms, scores } = search;
  const files = paths.map(({ path }, id) => {
    if (!allowed[id] || testSupport.test(path) || skip.test(path)) return;
    const words = [...new Set(tokens(path))];
    if (words.some(t => exclude.has(t))) return;
    return { path, words, calls: [], receivers: new Set(), images: 0, settings: config.test(path), schema: data.test(path) };
  });
  const names = new Set();
  for (const [file, line, kind, literal] of sites) {
    const f = files[file];
    if (kind !== 'boundary' || !f) continue;
    const [receiver, method] = literal.split('.');
    const name = receiver.replace(/(?:Client|Manager|Store|Queue|Publisher|Producer|Backend|Connection)$/i, '').toLowerCase();
    if (name.length >= 3) names.add(name);
    f.calls.push({ file, line, receiver, method });
    f.receivers.add(receiver);
  }
  for (const value of postings.image?.split(',') ?? []) {
    const f = files[docs[value >>> 8].file];
    if (f) f.images += value & 63;
  }
  const matched = new Uint16Array(docs.length);
  for (const term of terms) {
    if (!Object.hasOwn(postings, term)) continue;
    for (const value of postings[term].split(',')) {
      if (value & 63) matched[value >>> 8] += 2 + Math.min(3, value & 63);
    }
  }
  // Configuration and data contracts often have no named function. Look
  // for several independent field names in one source window. A popular
  // name in a path or repeated many times isn't a contract on its own.
  const fields = new Uint8Array(docs.length);
  for (const [kind, words] of [
    ['schema', 'transaction mutation snapshot checkpoint insert delete update upsert record key row table schema version state status persist store write read'],
    ['settings', 'channel websocket redis queue cache broker kafka celery server worker database backend postgres mysql sqlite storage endpoint url connection driver pubsub topic amqp host'],
  ]) {
    for (const word of words.split(' ')) {
      for (const code of postings[word]?.split(',') ?? []) {
        const id = code >>> 8;
        if ((code & 63) && files[docs[id].file]?.[kind]) fields[id]++;
      }
    }
  }
  // One manifest can cover several interchangeable deployment examples.
  // Break ties in favor of the smallest example with the same service count.
  const sizes = new Map(assemblyFiles.map(f => [f.path, f.size]));
  const compose = files.filter(f => f?.images && /compose.*ya?ml$/i.test(f.path))
    .sort((a, b) => b.images - a.images || sizes.get(a.path) - sizes.get(b.path))[0];
  const calls = [], picks = [];
  for (const f of files) {
    if (!f) continue;
    const { path, words } = f;
    f.weight = words.filter(t => terms.has(t)).length + (words.some(t => names.has(t)) ? 1 : 0)
      - (/^(?:develop|dev|src[-_]ui|web[_/]src)\//i.test(path) ? 4 : 0);
    f.adapter = adapter.test(path);
    for (const call of f.calls) {
      const { receiver, method } = call;
      if (!action.test(method)) continue;
      const hit = tokens(method).filter(t => terms.has(t)).length;
      const score = f.weight + hit * 2 + (f.adapter ? 2 : 0) + (/\w+Client$/.test(receiver) ? 4 : 0) + (f.receivers.size > 2 ? 1 : 0);
      calls.push({ ...call, score });
    }
  }
  for (const [id, d] of docs.entries()) {
    const f = files[d.file];
    if (!f) continue;
    const { path } = f;
    const startup = /(?:^|\/)(?:run|entrypoint(?:\.sh)?)$/.test(path) && !/\/init[-.]/.test(path);
    const notes = /\/README\.md$/i.test(path) && d.line === 1 && d.end > 3 && f.weight > 0;
    const contract = !d.name && d.end - d.line > 12 && fields[id] >= 2 && !/\.(?:md|txt|csv|jsonl)$/i.test(path);
    const endpoint = /^(?:get|post|put|dispatch|connect|__enter__)$/i.test(d.name);
    const code = d.end - d.line >= 3 && f.adapter && (action.test(d.name?.replace(/^_+/, '')) || endpoint);
    if (!startup && !notes && !contract && !code && f !== compose) continue;
    if (f === compose && f.weight < 0 && d.line > 30) continue;
    const relevance = Math.sqrt(matched[id]) + Math.min(3, Math.log10(1 + scores[id]));
    const declaration = tokens(d.qualified ?? d.name ?? '');
    const identity = new Set(declaration.filter(word => terms.has(word))).size;
    const value = f.weight + relevance + (startup || notes || f === compose ? 25 : 0)
      + (code ? identity + 2 * Math.log2(f.receivers.size + 1) + (endpoint ? 3 : 0) : 0)
      + (contract ? 6 + fields[id] * (f.settings || persistence.test(path) ? 2 : 1) : 0);
    picks.push({ id, f, value, contract });
  }
  const ids = [];
  let contracts = 0;
  for (const { id, f, contract } of picks.sort((a, b) => b.value - a.value)) {
    if ((f.count ?? 0) >= (f === compose ? 4 : f.schema ? 2 : 1)) continue;
    if (contract && contracts++ >= 3) continue;
    f.count = (f.count ?? 0) + 1;
    ids.push(id);
    if (ids.length >= 20) break;
  }
  for (const id of search.ranked) {
    const file = docs[id].file;
    if (testSupport.test(paths[file].path)) continue;
    if (!compose || files[file] === compose || !/compose.*ya?ml$/i.test(paths[file].path)) ids.push(id);
  }
  const counts = new Map();
  for (const c of calls.sort((a, b) => b.score - a.score)) {
    const n = counts.get(c.file) ?? 0;
    counts.set(c.file, n + 1);
    c.score -= n;
  }
  const crossings = calls.filter(c => c.score > 0).sort((a, b) => b.score - a.score).slice(0, 28);
  return { ...search, ranked: [...new Set(ids)], crossings, compose: compose?.path };
}
