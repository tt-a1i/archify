import { testSupport } from './architecture-query.mjs';
import { captureSources, excluded, inSubtree } from './snapshot.mjs';
import { displayed, preview } from './preview.mjs';
import { tokens } from './repository-index.mjs';

const boot = /(?:^|\/)(?:cmd\/|initializers\/|(?:main|init|application|server|boot|worker|startup|asgi|wsgi|manage|puma|sidekiq|entrypoint|index|run)(?:\.|$))/i;
const settings = /settings?|config|environment|properties|defaults?/i;
const proxy = /nginx|reverse.proxy|proxy\.conf/i;
const deploy = /(?:^|\/)(?:Procfile|Dockerfile|(?:docker-)?compose|systemd|helm|charts?|k8s|kubernetes|manifests?|deploy(?:ment)?s?|supervisor|ingress|run)(?:[./_-]|$)|\.service$/i;
const code = /\.(?:go|rb|ru|py|[cm]?[jt]sx?|java|kt|rs|cs|php|sh|scala|exs?|properties|ini|toml)$/i;
const additional = /\.(?:c|cc|cpp|cxx|h|hpp|swift|kts)$|(?:^|\/)(?:appsettings|settings|config|environment|defaults)(?:\.[^/]+)?\.json$/i;
const manifest = /(?:^|\/)(?:Procfile|Dockerfile|run|compose|nginx)(?:\.[^/]+)?$|\.(?:service|conf|ya?ml|tpl|erb|template|j2)$/i;

// Each role pairs a candidate pattern with a stronger signal for ranking.
// Search directly for identifier suffixes. These unanchored tests run on
// every source line, so consuming an arbitrary prefix repeats work on
// every word. A single preceding word character suffices for a named client.
const roles = [
  ['Process entry',
    /\b(?:func main|void main|def main|listenAndServe\w*|createServer|(?:init|start|run|boot)(?:Web|Server|Application|App)\w*|SpringApplication\.run|listen|serve\w*|get_wsgi_application|get_asgi_application)\s*\(|__name__.*__main__|Rails\.application\.initialize!|^\s*exec\s|(?:Action|RunE?):\s*run\w+/i,
    /func main|void main|def main|SpringApplication|__main__|(?:init|start|run)(?:Web|Server|App)|Rails\.application/i],
  ['Worker boot',
    /(?:start|run|init|boot|launch|configure)\w*(?:worker|queue|sidekiq|celery)|(?:worker|sidekiq|celery)\w*[.:_ ]+(?:start|run|configure|new|boot|init|main)|\b(?:sidekiq|celery)\b|^\s*worker:/i,
    /configure_server|start\w*worker|worker\w*\.start|celery\s+.*worker/i],
  ['Registration and DI',
    /\b(?:register\w*|init|mustInit\w*|provide|invoke|bind|ready|include_router|install\w*Plugin|addPlugin|usePlugin)\s*\(|after_initialize|\.initializer\b|@(?:Bean|Autowired|Configuration|Module|Injectable)\b|\bplugins?\.\w+\(/i,
    /after_initialize|register|mustInit|@Bean|\.provide/i],
  ['Build and optional modules',
    /^\s*\/\/\s*(?:go:build|\+build)\b|ConditionalOn\w+|#(?:if|ifdef)\b|\benterprise\w*[.(]|\b(?:require|import).*enterprise/i,
    /enterprise|go:build|ConditionalOn/i],
  ['Absent module handling',
    /\b(?:if|unless)\b[^;]{0,100}?(?:plugin|factory|provider|enterprise|module|registry|license|hook|impl|inject|backend|driver|interface|optional|cluster|init|new)[\w.() ]*(?:[!=]=+\s*|is (?:not )?)?(?:nil|null|undefined|None|present\?|enabled|available)|(?:except|rescue).*?(?:ImportError|LoadError|ModuleNotFound)|ConditionalOnMissingBean|\bSupported\s*=\s*false|\b(?:noop|fallback)\w*\(/i,
    /enterprise|factory|plugin|hook|interface|optional|Supported\s*=\s*false/i],
  ['Environment and defaults',
    /\b(?:getenv|lookupenv|setdefault|mustbool|mustint|muststring|setdefaults?|getproperty|ifzero)\s*\(|\b(?:ENV\[|ENV\.fetch|os\.environ|process\.env|settings\.\w+\s*=)|@Value\(|\$\{[^}]+[:-]|\b(?:default\w+|enabled|disabled)\s*[:=]/i,
    /ENV\.fetch|getenv|ifzero|\?\?|\|\||\$\{/i],
  ['Settings validation',
    /\b(?:validat\w*|check\w*(?:config|setting)\w*)\s*\(|\b(?:cannot|must not|incompatible|mutually exclusive|only supported|requires|raise|throw)\b/i,
    /incompatible|cannot|mutually exclusive|validate\w*(?:setting|config)|throw|raise/i],
  ['Reverse proxy',
    /^\s*(?:proxy_\w+|upstream|location|rewrite|try_files|server_name|listen|include|map)\s/i,
    /proxy_pass\s/i],
  ['Deployment',
    /^\s*(?:[\w.-]+:|ExecStart=|After=|Environment=|ENTRYPOINT|CMD\b|FROM\b|exec\b)/i,
    /ExecStart=(?!.*\becho\b)|command:|ENTRYPOINT|^worker:|kind:\s*(?:Deployment|Service)/i],
  ['Stores and queues',
    /\b(?:redis|postgres\w*|mysql|mongo\w*|elasticsearch|kafka|amqp|rabbitmq|nats|sidekiq|celery|datasource|sequelize|sql|db)\b|\b(?:new|create|connect|init|open)\w*(?:queue|broker|database|store|redis|producer|consumer)\w*\(/i,
    /\.new\b|\bnew\s|connect\(|\.open\(|create\w*(?:client|queue)|\.redis\s*=/i],
  ['Cluster messaging',
    /(?:broadcast|cluster|pubsub|publish|subscribe|fanout)\w*\s*[(.]|\.group_send\(/i,
    /cluster|broadcast|pubsub|group_send/i],
];
// Frameworks express the same boundary as a declaration, decorator,
// configuration key or runtime call. Keep the narrower signals separate
// from the broad lexical matches used to supplement explicit anchors.
const runtime = [
  ['Route mounts',
    /\b(?:route|addRoute|mount|HandleFunc|include_router|Route::\w+|Map(?:Get|Post|Put|Patch|Delete|Controllers|Group|GrpcService|Hub)|(?:app|router|routes?|mux)\.(?:get|post|put|patch|delete|use|all|group|handle|mount)|web::resource)\s*[(<]|@(?:Request|Get|Post|Put|Patch|Delete)Mapping\b|\[(?:Http\w+|Route)\b|\b(?:urlpattern\w*\s*=|path\(\s*['"]|(?:group|get|post|put|patch|delete|handle|scope)[( ]\s*['"]\/)/i,
    /\b(?:route|mount|include_router|Map\w+|Route::|(?:app|router)\.)|Mapping\b/i],
  ['Outbound clients',
    /\wClient\.\w+\s*[(<]|\b(?:new\s+\w*Client|(?:create|new|build|add)\w*Client(?:Factory|Pool|Builder)?|(?:client|https?|requests|axios|grpc)\.(?:get|post|put|patch|delete|head|request|newRequest|newClient|send|do|fetch|call|connect|open|publish|invoke|dial|stream)\w*|fetch|curl_init|dial\w*)\s*[(<]|\bHttp::\w+\(/i,
    /(?:new|create|build|add)\w*client|\b(?:requests|http|axios|grpc)\.|\w+Client\.\w+\(/i],
  ['Work queues',
    /(?:\b|_)(?:publish(?!ed)|subscribe(?![dr]))\w*\s*\(|(?:(?:queue|perform_async|apply_async|send_task|dispatch|\b\.delay)\w*|producer|consumer|broker)\s*\(|queue\.(?:add|push|pop|poll|submit|publish|consume|run|send|schedule|enqueue)\w*\(|@(?:KafkaListener|RabbitListener|Celery\.task|shared_task)\b/i,
    /enqueue|dequeue|subscribe|publish|dispatch|\.delay\(|\.apply_async\(|\w+queue\.\w+\(|new\w*queue/i],
  ['Storage drivers',
    /(?:\b(?:db|database|redis|storage)|store|repo|repository|dao|datacontext)(?:\.|::)(?:open|connect|query|execute|save|insert|write|create|find|get|set|update|table|disk)\w*\s*\(|\b(?:new|connect|use|add|open)\w*(?:dbcontext|database|redis|store|postgres|mysql|mongo|sql|sqlite)\w*\s*[(<]|\b(?:database[s_]*|datasource|connectionstrings?|db_connection|storage_driver)\s*["']?\s*[:=]|\buse\s+Ecto\.Repo\b/i,
    /(?:open|connect|add|create|use)\w*(?:db|store|sql|redis)|DATABASE|connectionstrings?|\.save\(/i],
];
const extra = {
  'Cluster messaging': /\bgroup_(?:add|send)\b|\b(?:bus|channel|events?|socket)\.(?:on|emit|send)\(|\.onmessage\s*=|\bnew\s+(?:WebSocket|EventSource)\s*\(/i,
  'Process entry': /\b(?:(?:fn|int)\s+main|WebApplication\.CreateBuilder|Host\.Create(?:Default|Application)Builder|app\.Run|builder\.Build|Supervisor\.start_link|Application\.start)\s*\(|\buse\s+Application\b|->handleRequest\(|^\s*@main\b/i,
  'Worker boot': /\b(?:AddHostedService|BackgroundService|start_link|start_child|Supervisor\.init|Oban\.start|perform_async|queue:work)\b/i,
  'Registration and DI': /\b(?:AddSingleton|AddScoped|AddTransient|AddHostedService|AddControllers|AddServiceDefaults|RegisterType|AddProject|AddResource|WithReference|(?:services|container)\.add\w*|fx\.(?:Provide|Invoke|Options)|(?:app|container)->(?:bind|singleton)|(?:endpoint|router|supervisor)\.init)\s*[(<]|(?:^|[,{])\s*(?:providers|children)\s*[:=]/i,
  'Environment and defaults': /\b(?:env|config|getSection|getConnectionString|GetEnvironmentVariable|(?:Application|System)\.(?:get|fetch)_env!?)\s*\(\s*['":]|\b(?:config|settings|environment)\s*\[|^\s*config\s+:\w+/i,
};
const naturalRoles = [...runtime, ...roles.map(([name, pattern, primary]) => {
  // Require a messaging operation even if a status flag mentions a cluster.
  if (name === 'Cluster messaging') {
    pattern = /(?:\b|_)(?:publish(?!ed)|subscribe(?![dr]))\w*\s*\(|(?:broadcast|pubsub|fanout)\w*\s*[(.]|cluster\.(?:send|emit)\w*\(/i;
  }
  const extend = re => extra[name] ? new RegExp(re.source + '|' + extra[name].source, 'i') : re;
  return [name, extend(pattern), extend(primary)];
})];
const signals = rules => new RegExp(rules.filter(([name]) => name !== 'Deployment').map(([, re]) => re.source).join('|'), 'i');
const anchoredSignal = signals(roles), naturalSignal = signals(naturalRoles);
const wiring = /(?:^|\/)(?:bootstrap|routes?|router|program|urls?|providers?|initializers?|application|supervisors?|container|startup|wiring|dependencies|workers?|consumers?|entrypoint|cmd|main|config|appsettings)(?:[.\/-]|$)/i;
const auxiliary = /(?:^|[_.\/-])(?:tools?|examples?|test\w*|samples?|stories|manual|static|assets|locales?|devtools?|scripts?)(?:[_.\/-]|$)/i;

// Explicit range expansion also accepts deployment files outside the AST index.
export function assemblySource(path, natural = true) {
  return code.test(path) || natural && additional.test(path)
    || manifest.test(path) && (proxy.test(path) || deploy.test(path) || settings.test(path));
}

// Follow calls back to the code assembling a subsystem. Where receivers
// are unresolved, rare class and method names are lexical leads only.
function references({ docs, paths, postings, dispatch }, { citations, linesById }, allowed) {
  const files = new Map();
  const covered = new Set([...citations.keys()].map(id => docs[id].file));
  const uses = file => {
    const { path } = paths[file];
    if (!files.has(path)) files.set(path, { calls: new Set(), names: new Set(), handlers: new Set() });
    return files.get(path);
  };
  // Only promote a printed enqueue or request with one matching route
  // or subscription. A common event may have many unrelated consumers.
  const destinations = new Map();
  for (const [from, to, site, line] of dispatch) {
    if (!line || !allowed[docs[to].file] || !linesById.get(from)?.has(site.line)) continue;
    const key = from + ':' + site.line;
    destinations.set(key, destinations.has(key) ? null : { to, line });
  }
  for (const target of destinations.values()) {
    if (target && !linesById.get(target.to)?.has(target.line)) uses(docs[target.to].file).handlers.add(target.line);
  }
  const visited = new Set();
  for (const id of citations.keys()) {
    const d = docs[id];
    for (const [caller, line] of d.callers ?? []) {
      const { file } = docs[caller];
      if (allowed[file] && !covered.has(file)) uses(file).calls.add(line);
    }
    for (const name of [d.name, d.qualified?.split('.')[0].replace(/^\*/, '')]) {
      if (!name || name.length < 6 || visited.has(name) || !/[a-z][_A-Z]|^[A-Z]/.test(name)) continue;
      visited.add(name);
      const key = name.toLowerCase();
      if (!Object.hasOwn(postings, key)) continue;
      const mentions = postings[key].split(',', 129);
      if (mentions.length > 128) continue;
      for (const code of mentions) {
        const { file } = docs[code >>> 8];
        if ((code & 63) && allowed[file] && !covered.has(file)) uses(file).names.add(name);
      }
    }
  }
  return files;
}

// Scan beyond the query-refined AST sample. Keep separate sites for
// distant branches and share a separate excerpt budget across roles.
export function assembly(session, index, results, context) {
  const { terms, anchors, exclude, ranked, focused, subjects, compose, natural } = results;
  const rules = natural ? naturalRoles : roles;
  const signal = natural ? naturalSignal : anchoredSignal;
  const topical = focused && subjects;
  const refs = topical || results.crossings ? references(index, context, results.allowed) : new Map();
  const neighbors = new Set(ranked.slice(0, 40).map(id => index.paths[index.docs[id].file].path));
  const folders = new Set([...neighbors].map(p => p.slice(0, p.lastIndexOf('/') + 1)).filter(folder => folder.length > 4));
  const symbols = new Set(ranked.slice(0, 30).map(id => index.docs[id].name?.toLowerCase()).filter(s => s?.length >= 6));
  const relevance = text => [...new Set(tokens(text))].reduce((sum, t) =>
    sum + (natural && symbols.has(t) ? 7 : anchors.has(t) ? 5 : subjects?.has(t) ? 3 : terms.has(t) ? 1 : 0), 0);
  const candidates = [];
  for (const file of index.assemblyFiles) {
    const { path } = file;
    // Distribution directories can hold the actual packaged proxy and service units.
    const candidatePath = manifest.test(path) ? path.replace(/^dist\//, '') : path;
    if (!inSubtree(file, session.scope ?? '.') || excluded.test(candidatePath) ||
        /(?:^|\/)(?:\.devcontainer|spec|mocks?|testdata|migrations?|locales?)\//i.test(path)) continue;
    if (natural && testSupport.test(path)) continue;
    const config = settings.test(path), nginx = proxy.test(path), deployment = manifest.test(path) && deploy.test(path) && !(natural && code.test(path));
    if (!assemblySource(path, natural)) continue;
    if (compose && /compose.*ya?ml$/i.test(path) && compose !== path) continue;
    if (tokens(path).some(t => exclude.has(t))) continue;
    const near = neighbors.has(path);
    const parent = folders.has(path.slice(0, path.lastIndexOf('/') + 1));
    const overlap = relevance(path);
    const uses = refs.get(path);
    const links = uses ? Math.min(16, Math.log2(1 + uses.calls.size) * 3 + uses.names.size) : 0;
    const priority = natural ? (wiring.test(path) ? 4 : 0) + (near ? 4 : parent ? 3 : 0)
      - (auxiliary.test(path) || /\.[jt]sx$|(?:^|\/)(?:web[_/]src|src[-_]ui)\//i.test(path) ? 15 : 0) : 0;
    const score = priority + overlap + (focused && near ? 8 : 0)
      + (boot.test(path) ? 5 : 0) + (config ? 2 : 0) + (nginx || deployment ? 4 : 0);
    const related = near || parent || overlap >= 3;
    candidates.push({ ...file, score, config, nginx, deployment, related, uses, links });
  }
  // Scan handler files early without boosting unrelated matches in them.
  const scanPriority = file => file.score + file.links + (file.uses?.handlers.size ? 12 : 0);
  candidates.sort((a, b) => scanPriority(b) - scanPriority(a));
  const pools = rules.map(([name]) => ({ name, hits: [] }));
  const crossFile = [], handlers = [];
  const [count, mb, budget] = topical ? [600, 4, 5400] : natural ? [1400, 8, 14000] : [3000, 16, 14000];
  let bytes = mb << 20;
  const selected = [];
  for (const file of candidates) {
    if (selected.length === count) break;
    if (file.size > Math.min(bytes, 512 << 10)) continue;
    bytes -= file.size;
    selected.push(file);
  }
  const sources = captureSources({ root: session.root }, selected);
  for (const file of sources) {
    const best = rules.map(() => []);
    const initializer = /(?:^|\/)(?:init\.|initializers\/)/i.test(file.path);
    const lines = file.text.replace(/(?:\r\n|\r|\n)$/, '').split(/\r\n?|\n/);
    let reference;
    for (const [i, row] of lines.entries()) {
      if (natural && /^\s*(?:(?:import|from|using)\s+|\/\*|-- )/.test(row)) continue;
      if (row.length > 500 || !row.trim()) continue;
      if (/^\s*(?:# |\/\/|\*)/.test(row) && !/go:build|\+build/.test(row)) continue;
      let overlap;
      if (file.uses) {
        const bound = file.uses.calls.has(i + 1);
        if (file.uses.handlers.has(i + 1)) {
          overlap = relevance(row);
          const score = file.score + file.links + overlap + 32;
          handlers.push({ path: file.path, i, lines, score, related: true, entry: true });
        } else if (bound || file.uses.names.size && row.match(/\b\w+(?=\s*[.(])/g)?.some(word => file.uses.names.has(word))) {
          overlap = relevance(row);
          const score = file.score + file.links + overlap + (bound ? 16 : 8) + (/\bnew\s+/.test(row) ? 20 : 0);
          if (!reference || score > reference.score) reference = { path: file.path, i, lines, score, related: true };
        }
      }
      if (!file.deployment && !signal.test(row)) continue;
      // A diagnostic string can mention several services without wiring
      // any of them. Keep quoted keys, but ignore prose and line comments.
      const statement = natural && !file.deployment
        ? row.replace(/\s+\/\/ .*/, '').replace(/(["'`])[^"'`]*\1/g, str => str.includes(' ') ? '""' : str) : row;
      for (const [j, [name, pattern, primary]] of rules.entries()) {
        if (!pattern.test(statement)) continue;
        if (name === 'Reverse proxy' && !file.nginx) continue;
        if (name === 'Deployment' && !file.deployment) continue;
        if (name === 'Settings validation' && !file.config && !settings.test(row)) continue;
        if (natural && name === 'Process entry' && /\bserver\w+\s*\(/i.test(statement)) continue;
        if (natural && name === 'Registration and DI' && /(?:\.|::)(?:init|bind)\(/i.test(row) && !primary.test(row)) continue;
        const score = file.score + (overlap ??= relevance(row)) + (primary.test(row) ? 10 : 0)
          + (name === 'Registration and DI' ? file.links : 0)
          + (initializer && /init|configure|register/i.test(row) ? 6 : 0)
          + (/^(?:\s*func main|.*proxy_pass\s|.*go:build)/i.test(row) ? 6 : 0)
          + (/ENV|environ|getenv/i.test(row) && /worker|sidekiq|celery|server|puma|boot/i.test(file.path + row) ? 5 : 0);
        const sites = best[j];
        const previous = sites.at(-1);
        const related = !topical || file.related || overlap >= 3
          || name === 'Process entry' || name === 'Deployment' && file.deployment && primary.test(row);
        const hit = { path: file.path, i, lines, score, related };
        if (!previous || i - previous.i > 16) sites.push(hit);
        else if (score > previous.score) sites[sites.length - 1] = hit;
      }
    }
    if (reference) crossFile.push(reference);
    for (const [j, sites] of best.entries()) {
      sites.sort((a, b) => b.score - a.score);
      for (const [k, site] of sites.slice(0, 4).entries()) {
        site.score -= k * 2;
        pools[j].hits.push(site);
      }
    }
  }
  if (crossFile.length) pools.unshift({ name: 'Cross-file matches', hits: crossFile });
  if (handlers.length) pools.unshift({ name: 'Dispatch targets', hits: handlers });
  if (natural) matchChannels(pools, index, relevance);
  return excerpts(session, pools, sources.length, candidates.length, budget, natural, context.admit);
}

// A subscription can itself be found during assembly. Rank the other
// side of the same named channel alongside it, without assuming delivery.
function matchChannels(pools, index, relevance) {
  const channels = new Map(), events = [];
  for (const hit of pools.find(p => p.name === 'Cluster messaging').hits) {
    const match = /\b(group_add|group_send|subscribe|publish|emit|send|on)\s*\)?\s*\(\s*["']([\w.:/-]{6,80})["']/i.exec(hit.lines[hit.i]);
    if (!match) continue;
    const [, method, key] = match;
    const side = /^(?:group_add|subscribe|on)$/i.test(method) ? 0 : 1;
    if (!channels.has(key)) channels.set(key, [[], []]);
    channels.get(key)[side].push(hit);
  }
  for (const [listeners, publishers] of channels.values()) {
    if (!listeners.length || !publishers.length || listeners.length + publishers.length > 32) continue;
    const pair = [...listeners, ...publishers];
    if (!pair.some(hit => hit.related)) continue;
    for (const hit of pair) {
      hit.related = true;
      hit.score += 32;
    }
    events.push(...eventPair(index, listeners, publishers, relevance));
  }
  if (events.length) pools.unshift({ name: 'Event payloads and handlers', hits: events });
}

// Event envelopes often name the receiving method. Require both a
// matching channel and a declaration in the subscriber's own file.
function eventPair({ docs, paths, postings }, listeners, publishers, relevance) {
  const receivers = new Map(listeners.map(hit => [hit.path, hit]));
  let best;
  for (const sender of publishers) {
    for (let i = Math.max(0, sender.i - 100); i <= Math.min(sender.lines.length - 1, sender.i + 100); i++) {
      const row = sender.lines[i];
      if (row.length > 500 || /^\s*(?:#|\/\/|\/\*|\*)/.test(row)) continue;
      const name = /\b(?:event|type|action|kind)["']?\s*[:=]\s*["']([a-z_][\w.]{3,79})["']/i.exec(row)?.[1].replaceAll('.', '_');
      if (!name || !Object.hasOwn(postings, name.toLowerCase())) continue;
      for (const value of postings[name.toLowerCase()].split(',', 64)) {
        if (!(value & 128)) continue;
        const d = docs[value >>> 8];
        const listener = receivers.get(paths[d.file].path);
        if (!listener || d.name !== name) continue;
        const score = sender.score + relevance(name) - Math.abs(i - sender.i) / 16;
        if (!best || best.score < score) best = { sender, i, listener, d, score };
      }
    }
  }
  if (!best) return [];
  const { sender, i, listener, d, score } = best;
  return [{ ...sender, i, score }, { ...listener, i: d.line - 1, score, entry: true, end: d.end }];
}

function excerpts(session, pools, scanned, eligible, budget, natural, admit) {
  const visible = new Map();
  function mark(e) {
    for (const n of displayed(preview(e))) visible.set(e.path + ':' + n, e.id);
  }
  session.evidence.forEach(mark);
  for (const pool of pools) pool.hits.sort((a, b) => b.score - a.score);
  const order = natural ? [...pools].sort((a, b) => (b.hits[0]?.score ?? 0) - (a.hits[0]?.score ?? 0)) : pools;
  // Reserve room for numbered Markdown lines and headings in addition to source bytes.
  const added = [];
  for (let rank = 0; rank < 4; rank++) {
    for (const { hits } of order) {
      const hit = hits[rank];
      if (!hit?.related || natural && hit.score < 1) continue;
      const { path, i, lines } = hit;
      if (visible.has(path + ':' + (i + 1))) continue;
      let line = hit.entry ? i + 1 : Math.max(1, i - 9);
      let end = Math.min(hit.end ?? lines.length, i + (hit.entry || i < 6 ? 21 : 13));
      if (natural) {
        for (let n = i; n >= line; n--) if (visible.has(path + ':' + n)) line = n + 1;
        for (let n = i + 2; n <= end; n++) if (visible.has(path + ':' + n)) end = n - 1;
      }
      while (line < i + 1 && visible.has(path + ':' + line)) line++;
      while (end > i + 1 && visible.has(path + ':' + end)) end--;
      // Never discard the matched line just because its neighbors are long.
      while (line < end && Buffer.byteLength(lines.slice(line - 1, end).join('\n')) > 1100) {
        if (i + 1 - line > end - i - 1) line++;
        else end--;
      }
      const text = lines.slice(line - 1, end).join('\n');
      const cost = Buffer.byteLength(path + text) + 80 + (end - line + 1) * 9;
      if (cost > Math.min(1600, budget)) continue;
      const e = { id: 'E' + (session.evidence.length + 1), path, line, end_line: end, text };
      if (!admit(e)) continue;
      session.evidence.push(e);
      mark(e);
      added.push(e.id);
      budget -= cost;
    }
  }
  // One excerpt may cover several facets. Only count printed lines, and
  // propose a range around a real site that the agent has yet to see.
  const roles = pools.map(({ name, hits }) => {
    const refs = [];
    let expand;
    for (const { path, i, lines } of hits) {
      const id = visible.get(path + ':' + (i + 1));
      if (id) refs.push(id + ':' + (i + 1));
      else if (!expand && !/^--|[`|]/.test(path)) {
        expand = path + ':' + Math.max(1, i - 8) + '-' + Math.min(lines.length, i + 12);
      }
      if (refs.length === 2) break;
    }
    return { name, matches: hits.length, refs, expand: refs.length < 2 ? expand : undefined };
  });
  return { plan: { scanned, eligible, added, roles }, visible };
}
