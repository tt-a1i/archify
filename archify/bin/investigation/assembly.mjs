import { captureSources, excluded, inSubtree } from './snapshot.mjs';
import { displayed, preview } from './preview.mjs';
import { tokens } from './repository-index.mjs';

const boot = /(?:^|\/)(?:cmd\/|initializers\/|(?:main|init|application|server|boot|worker|startup|asgi|wsgi|manage|puma|sidekiq|entrypoint|index|run)(?:\.|$))/i;
const settings = /settings?|config|environment|properties|defaults?/i;
const proxy = /nginx|reverse.proxy|proxy\.conf/i;
const deploy = /(?:^|\/)(?:Procfile|Dockerfile|(?:docker-)?compose|systemd|helm|charts?|k8s|kubernetes|manifests?|deploy(?:ment)?s?|supervisor|ingress|run)(?:[./_-]|$)|\.service$/i;
const code = /\.(?:go|rb|ru|py|[cm]?[jt]sx?|java|kt|rs|cs|php|sh|scala|exs?|properties|ini|toml)$/i;
const manifest = /(?:^|\/)(?:Procfile|Dockerfile|run|compose|nginx)(?:\.[^/]+)?$|\.(?:service|conf|ya?ml|tpl|erb|template|j2)$/i;

// Each role pairs a candidate pattern with a stronger signal for ranking.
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
    /\b\w*(?:broadcast|cluster|pubsub|publish|subscribe|fanout)\w*\s*[(.]|\.group_send\(/i,
    /cluster|broadcast|pubsub|group_send/i],
];
const signal = new RegExp(roles.filter(([name]) => name !== 'Deployment').map(([, re]) => re.source).join('|'), 'i');

// Explicit range expansion also accepts deployment files outside the AST index.
export function assemblySource(path) {
  return code.test(path) || manifest.test(path) && (proxy.test(path) || deploy.test(path) || settings.test(path));
}

// Scan beyond the query-refined AST sample. Keep separate sites for
// distant branches and share a separate excerpt budget across roles.
export function assembly(session, index, { terms, anchors, exclude, ranked, focused, subjects }) {
  const neighbors = new Set(ranked.slice(0, 40).map(id => index.paths[index.docs[id].file].path));
  const relevance = text => [...new Set(tokens(text))].reduce((sum, t) =>
    sum + (anchors.has(t) ? 5 : terms.has(t) ? 1 : 0), 0);
  const candidates = [];
  for (const file of index.assemblyFiles) {
    const { path } = file;
    // Distribution directories can hold the actual packaged proxy and service units.
    const candidatePath = manifest.test(path) ? path.replace(/^dist\//, '') : path;
    if (!inSubtree(file, session.scope ?? '.') || excluded.test(candidatePath) ||
        /(?:^|\/)(?:\.devcontainer|spec|mocks?|testdata|migrations?|locales?)\//i.test(path)) continue;
    const config = settings.test(path), nginx = proxy.test(path), deployment = manifest.test(path) && deploy.test(path);
    if (!assemblySource(path)) continue;
    if (tokens(path).some(t => exclude.has(t))) continue;
    const score = relevance(path) + (focused && neighbors.has(path) ? 8 : 0)
      + (boot.test(path) ? 5 : 0) + (config ? 2 : 0) + (nginx || deployment ? 4 : 0);
    candidates.push({ ...file, score, config, nginx, deployment });
  }
  candidates.sort((a, b) => b.score - a.score);
  const pools = roles.map(([name]) => ({ name, hits: [], refs: [] }));
  const topical = focused && subjects;
  let bytes = (topical ? 5 : 16) << 20;
  const selected = [];
  for (const file of candidates) {
    if (selected.length === (topical ? 750 : 3000)) break;
    if (file.size > Math.min(bytes, 512 << 10)) continue;
    bytes -= file.size;
    selected.push(file);
  }
  const sources = captureSources({ root: session.root }, selected);
  for (const file of sources) {
    const best = roles.map(() => []);
    const initializer = /(?:^|\/)(?:init\.|initializers\/)/i.test(file.path);
    const lines = file.text.replace(/(?:\r\n|\r|\n)$/, '').split(/\r\n?|\n/);
    for (const [i, row] of lines.entries()) {
      if (row.length > 500 || !row.trim() || (!file.deployment && !signal.test(row))) continue;
      if (/^\s*(?:# |\/\/|\*)/.test(row) && !/go:build|\+build/.test(row)) continue;
      for (const [j, [name, pattern, primary]] of roles.entries()) {
        if (!pattern.test(row)) continue;
        if (name === 'Reverse proxy' && !file.nginx) continue;
        if (name === 'Deployment' && !file.deployment) continue;
        if (name === 'Settings validation' && !file.config && !settings.test(row)) continue;
        const score = file.score + relevance(row) + (primary.test(row) ? 10 : 0)
          + (initializer && /init|configure|register/i.test(row) ? 6 : 0)
          + (/^(?:\s*func main|.*proxy_pass\s|.*go:build)/i.test(row) ? 6 : 0)
          + (/ENV|environ|getenv/i.test(row) && /worker|sidekiq|celery|server|puma|boot/i.test(file.path + row) ? 5 : 0);
        const sites = best[j];
        const previous = sites.at(-1);
        const hit = { path: file.path, i, lines, score };
        if (!previous || i - previous.i > 16) sites.push(hit);
        else if (score > previous.score) sites[sites.length - 1] = hit;
      }
    }
    for (const [j, sites] of best.entries()) {
      sites.sort((a, b) => b.score - a.score);
      for (const [k, site] of sites.slice(0, 4).entries()) {
        site.score -= k * 2;
        pools[j].hits.push(site);
      }
    }
  }
  return excerpts(session, pools, sources.length, candidates.length, topical ? 5400 : 14000);
}

function excerpts(session, pools, scanned, eligible, budget) {
  const visible = new Map();
  function mark(e) {
    for (const n of displayed(preview(e))) visible.set(e.path + ':' + n, e.id);
  }
  session.evidence.forEach(mark);
  for (const pool of pools) pool.hits.sort((a, b) => b.score - a.score);
  // Reserve room for numbered Markdown lines and headings in addition to source bytes.
  const added = [];
  for (let rank = 0; rank < 4; rank++) {
    for (const { hits, refs } of pools) {
      const hit = hits[rank];
      if (!hit) continue;
      const { path, i, lines } = hit;
      const ref = visible.get(path + ':' + (i + 1));
      if (ref) {
        refs.push(ref + ' line ' + (i + 1));
        continue;
      }
      let line = Math.max(1, i - 9), end = Math.min(lines.length, i + (i < 6 ? 21 : 13));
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
      session.evidence.push(e);
      mark(e);
      added.push(e.id);
      refs.push(e.id + ' line ' + (i + 1));
      budget -= cost;
    }
  }
  return { scanned, eligible, added,
    roles: pools.map(({ name, hits, refs }) => ({ name, matches: hits.length, refs })) };
}
