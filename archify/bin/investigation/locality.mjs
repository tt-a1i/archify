import { testSupport } from './architecture-query.mjs';
import { tokens } from './repository-index.mjs';

// Compare query evidence at two scales. A cluster of distinct operations
// in one file is stronger than many occurrences of the same word. Give
// the declaration itself priority over its path and neighboring functions.
const stem = word => word.replace(/([^s])s$/, '$1').replace(/(?:ation|ator|ing|ed)$/, '');
const code = /\.(?:go|py|[cm]?[jt]sx?|rs|java|php|rb|cs|cpp|c|kt)$/;
const additionalCode = /\.(?:exs?|scala|swift|cc|h)$/;
const ignored = /(?:^|\/)(?:mocks?|tests?|fixtures?|\w*migrations?|generated|testdata|e2e|__tests__|vendor|examples?|locales?)(?:\/|$)|(?:_gen|_mock|\.gen|\.stories)\./i;
const ingress = /(?:^|\/)(?:api|rpc|grpc|views?|routes?|controllers?|handlers?|endpoints?)(?:[./_-]|$)|(?:Controller|Resource|Handler)\./i;
const callback = /^<callback of .*\.(get|post|put|delete|patch)\(/i;

// Repeated action words can be the only link between a title and a path
// when the author supplied translations of the individual steps.
const operations = {
  导出: 'export', 导入: 'import', 导航: 'navigation', 合并: 'merge', 投递: 'deliver', 定时: 'scheduled',
  提醒: 'reminder', 发送: 'send', 注册: 'registration', 出站: 'outgoing', 协作: 'collaboration',
  归档: 'archive', 更新: 'update', 删除: 'delete', 恢复: 'restore', 搜索: 'search', 消息: 'message',
  下载: 'download', 登录: 'login', 授权: 'authorize', 令牌: 'token', 运行器: 'runner', 事务: 'transaction',
  同步: 'sync', 复制: 'replicate', 清理: 'cleanup', 撤销: 'revoke', 订阅: 'subscribe', 通知: 'notify',
};

export function locality(index, session, results, groups, matches, positive = session.question) {
  const { docs, paths, postings } = index;
  const { allowed, exclude, subjects } = results;
  const clauses = session.coverage ?? [];
  const n = docs.length;
  if (subjects && /集群|后台进程|系统全貌|各(?:个)?服务|微服务|整体架构|(?<!子)系统架构|部署|\b(?:cluster|deployment|microservices|overview|system architecture)\b/i.test(positive)) return;
  const fields = new Map();
  // Questions in English include scaffolding that also occurs in code.
  // Preserve the name of the feature, but don't give "which" or "while"
  // the same weight as an actual declaration or a translated concept.
  const title = new Set(tokens(clauses[0]?.text ?? session.question).filter(word => !subjects ||
    (results.terms.has(word) && !/^(?:why|where|when|who|which|while|my|please|would|could|you|into|through|behind|using|each|components?|services?|architecture)$/.test(word))));
  function register(word, multiplier) {
    if (word.length < 3 || exclude.has(word)) return;
    const base = stem(word);
    if (!fields.has(base)) fields.set(base, { keys: new Set(), count: 0 });
    const field = fields.get(base);
    field.keys.add(word);
    field.keys.add(base);
    field.keys.add(base + 's');
    field.count += multiplier;
  }
  for (const phrase of groups.all) for (const word of new Set(tokens(phrase))) register(word, 1);
  let repeated = false;
  for (const [key, action] of Object.entries(operations)) {
    const count = positive.split(key).length - 1;
    if (!count) continue;
    if (count >= 3) {
      title.add(action);
      repeated = true;
    }
    register(action, count);
  }
  for (const word of subjects ?? []) title.add(word);
  for (const word of title) register(word, 4);
  for (const word of results.terms) if (!fields.has(stem(word))) register(word, 0.5);
  const files = paths.map(({ path }, i) => allowed[i] && (code.test(path) || subjects && additionalCode.test(path))
    && !(subjects && testSupport.test(path)) && !ignored.test(path) && !tokens(path).some(t => exclude.has(t))
    ? { path, pathScore: 0, phraseScore: 0, body: 0, best: 0, ids: [] } : null);
  const local = new Float32Array(n), direct = new Float32Array(n);

  for (const field of fields.values()) {
    const lists = [...field.keys].filter(k => Object.hasOwn(postings, k)).map(k => postings[k].split(','));
    const count = lists.reduce((sum, list) => sum + list.length, 0);
    if (!count) continue;
    const idf = Math.min(6, Math.log(1 + n / count));
    const weight = idf * Math.sqrt(Math.min(9, field.count));

    const touched = new Map();
    for (const list of lists) for (const value of list) {
      const id = value >>> 8, tf = value & 63, file = files[docs[id].file];
      if (!file) continue;
      const hit = (value & 128 ? 1.5 : 0) + (tf ? 1 + Math.log(tf) / 3 : 0);
      if (hit) local[id] += weight * hit;
      field.found = true;
      const mask = touched.get(file) ?? 0;
      if (hit && !(mask & 1)) file.body += weight;
      if ((value & 64) && !(mask & 2)) file.pathScore += weight;
      touched.set(file, mask | (hit ? 1 : 0) | (value & 64 ? 2 : 0));
    }
  }
  for (const pool of matches.values()) {
    const weight = Math.min(7, Math.log(1 + n / pool.size));
    const byFile = new Map();
    for (const [id, strength] of pool) {
      const file = files[docs[id].file];
      if (!file) continue;
      const value = weight * (strength === 1 ? 0.55 : strength === 3 ? 1.5 : 2.5);
      direct[id] += value;
      byFile.set(file, Math.max(byFile.get(file) ?? 0, value));
    }
    for (const [file, value] of byFile) {
      file.phraseScore += value;
    }
  }
  for (const [id, d] of docs.entries()) {
    const f = files[d.file];
    if (!f) continue;
    f.ids.push(id);
    f.best = Math.max(f.best, local[id] + direct[id]);
  }
  for (const file of files) {
    if (!file) continue;
    const length = file.ids.reduce((max, id) => Math.max(max, docs[id].end), 1);
    file.weight = (file.body + 2 * file.phraseScore + 9 * file.pathScore + file.best) / Math.pow(1 + length / 1800, 0.4);
    if (!/frontend|component|browser|widget|前端|浏览器|组件/i.test(session.question)
      && /(?:^|\/)(?:web\/src|components|scenes|mcp|management\/commands|devtest|ui|frontend|widgets)(?:\/|$)|_devtest\./.test(file.path)) file.weight *= 0.52;
  }
  if (subjects) weightArchitecture(index, files, session.question, results.terms);
  const top = files.filter(Boolean).sort((a, b) => b.weight - a.weight);
  const peak = top[0]?.weight;
  if (!peak) return;
  // Diffuse queries still need broad module coverage. When only a few
  // files are strong matches, spend more space on their implementations.
  const topical = [...title].some(term => {
    const frequency = Object.hasOwn(postings, term) ? postings[term].split(',').length : 0;
    return frequency && frequency < n * 0.1 && top.slice(0, 10).filter(f => tokens(f.path).includes(term)).length >= 3;
  });
  const matched = subjects && [...subjects].some(t => fields.get(stem(t))?.found);
  const focused = matched ? n > 60 : n > 100 && (topical || (top[9]?.weight ?? 0) < peak * 0.60);
  if (!focused) return;
  if (session.type === 'architecture' && !matched && !groups.all.length && !repeated
      && ![...title].some(t => session.question.toLowerCase().split(t).length > 2)) return;
  const ranks = new Float32Array(n);
  for (const file of top) {
    if (file.weight < peak * (matched ? 0.04 : 0.1)) break;
    const affinity = file.weight / peak;
    const subject = tokens(file.path).some(w => title.has(w));
    for (const id of file.ids) {
      const d = docs[id], size = d.end - d.line + 1;
      const hit = local[id] + direct[id] * 2;
      const action = tokens(d.name ?? '').some(t => title.has(t)) ? 1.5 : 1;
      // A leading anonymous window with no body hit is usually imports or a license.
      const header = subjects && !hit && d.line === 1 && file.ids.length > 1;
      const specificity = d.name ? 1 : header ? 0.4 : 0.65;
      const density = hit / (1 + size / 240) ** 0.75 + file.pathScore * 1.6 + 24;
      const lengthPenalty = Math.min(1, Math.sqrt(size / 12)) / Math.max(1, size / 450);
      ranks[id] = specificity * action * (subject ? 1.3 : 1) * density * affinity ** 1.55 * lengthPenalty;
    }
  }
  const order = [...ranks.keys()].filter(i => ranks[i] > 0).sort((a, b) => ranks[b] - ranks[a]);
  // Reward declarations reached by several lexical anchors. Bound fanout
  // so a large dispatcher or a ubiquitous utility cannot swamp the query.
  const incoming = new Map();
  const vote = (from, to, factor) => {
    if (!allowed[docs[to].file]) return;
    incoming.set(to, (incoming.get(to) ?? 0) + ranks[from] * factor);
  };
  const seeds = new Set(order.slice(0, 20));
  for (const id of seeds) {
    const d = docs[id];
    for (const [to] of d.calls ?? []) vote(id, to, 0.24);
    for (const [to] of d.callers ?? []) vote(id, to, 0.12);
  }
  for (const [from, to] of index.dispatch) {
    if (seeds.has(from)) vote(from, to, 0.22);
    if (seeds.has(to)) vote(to, from, 0.28);
  }
  const cap = ranks[order[0]] * 0.4;
  for (const [id, value] of incoming) {
    ranks[id] += Math.min(value, cap, ranks[id]);
  }
  order.sort((a, b) => ranks[b] - ranks[a]);
  // Give each clause a first choice among plausible implementations.
  const slots = new Set();
  const shortlist = order.slice(0, 60);
  for (const part of results.parts) {
    let best, score = 0;
    for (const id of shortlist) {
      const value = ranks[id] * Math.sqrt(part[id]);
      if (value > score) { score = value; best = id; }
    }
    if (best !== undefined && ranks[best] >= ranks[order[0]] * 0.15) slots.add(best);
  }
  if (matched) {
    const endpoint = incomingEndpoint(index, files, subjects, seeds, local);
    if (endpoint !== undefined) slots.add(endpoint);
  }
  // A request can fan out across sibling API endpoints or cross a queue
  // into a worker whose bootstrap does not mention the concrete job name.
  const bridges = [];
  if (session.type === 'workflow' || session.type === 'sequence') {
    const workers = [], routes = [];
    for (const id of order) {
      const d = docs[id];
      if (!d.name) continue;
      if (callback.test(d.name) && tokens(d.name).some(word => title.has(word))) routes.push(id);
      if (results.terms.has('worker') && /(?:^|\/)worker\.\w+$/.test(paths[d.file].path)
          && /^(init|main|start|run|process)$/i.test(d.name)) workers.push(id);
    }
    bridges.push(...routes.slice(0, 5), ...workers.slice(0, 1));
  }
  return [...new Set([...slots, ...order.slice(0, 6), ...bridges, ...order.slice(0, 120)])];
}

// A file full of implementation methods can crowd out the request handler.
// Reserve one slot for an operation on the API side of an import or call.
// Named route callbacks can expose the operation directly in the URL.
function incomingEndpoint({ docs, imports }, files, subjects, seeds, local) {
  const primary = new Set([...seeds].map(id => docs[id].file));
  const adjacent = new Set();
  for (const [from, , to] of imports) if (primary.has(to)) adjacent.add(from);
  let best, score = 0;
  for (const [file, f] of files.entries()) {
    if (!f || primary.has(file) || !ingress.test(f.path)) continue;
    for (const id of f.ids) {
      const d = docs[id];
      const length = d.end - d.line + 1;
      if (!d.name || length < 4 || !tokens(d.name).some(t => subjects.has(t) || subjects.has(t.replace(/s$/, '')))) continue;
      const route = callback.test(d.name) && d.name.toLowerCase().split(/\W+/).some(t => subjects.has(t));
      const calls = d.calls?.some(([to]) => seeds.has(to));
      if (!route && !calls && !adjacent.has(file)) continue;
      const value = (local[id] + f.pathScore + f.best) * (calls ? 2 : 1) * Math.min(1, Math.sqrt(length / 40));
      if (value > score) { best = id; score = value; }
    }
  }
  return best;
}

// Without resolved calls, follow a rare filename mention and its other
// collaborators. For a compound name like BillingClient, "billing" in
// another controller can also point to the concrete route or repository.
function weightArchitecture({ docs, postings, sites }, files, question, terms) {
  const ui = /前端|界面|页面|网页|\b(?:frontend|ui|web page|rendering)\b/i.test(question);
  const service = /(?:controller|resource|provider|service|client|server|handler|processor|repository|storage|store|worker|queue|consumer|router)s?\./i;
  const callers = new Float64Array(files.length), targets = new Float64Array(files.length);
  const edges = [], domainVotes = new Float64Array(files.length);
  for (const [id, file] of files.entries()) {
    if (!file || !file.ids.length) continue;
    file.base = file.path.split('/').at(-1).split('.')[0];
    file.unbound = !file.ids.some(i => docs[i].name);
    if (!file.unbound) continue;
    const [name, domain] = tokens(file.base);
    const names = new Set([name]);
    if (domain?.length >= 3 && service.test(file.path)) {
      const single = domain.replace(/s$/, '');
      names.add(single);
      names.add(single + 's');
    }
    for (const key of names) {
      if (!key || key.length < 3 || !Object.hasOwn(postings, key)) continue;
      const mentions = postings[key].split(',', 129);
      if (mentions.length > 128) continue;
      for (const code of mentions) {
        const caller = docs[code >>> 8].file;
        if (!(code & 63) || caller === id || !files[caller]) continue;
        if (key === name) {
          callers[caller] = Math.max(callers[caller], file.weight);
          edges.push([caller, id]);
        } else if (service.test(files[caller].path)) {
          domainVotes[id] = Math.max(domainVotes[id], files[caller].body + files[caller].best);
        }
      }
    }
  }
  for (const [from, to] of edges) {
    const vote = files[from].weight + 0.5 * callers[from];
    const scale = (service.test(files[from].path) ? 1.5 : 1) * (service.test(files[to].path) ? 0.8 : 0.3);
    targets[to] = Math.max(targets[to], vote * scale);
  }
  for (const [file, , kind] of sites) {
    const f = files[file];
    if (f?.unbound && kind === 'boundary') f.boundary = true;
  }
  for (const [id, file] of files.entries()) {
    if (!file?.base) continue;
    file.weight += callers[id] * 0.5 + targets[id] + domainVotes[id];
    const { base, unbound } = file;
    if (unbound && tokens(base).some(t => terms.has(t)) && !service.test(file.path)) file.weight *= 1 + 2 / Math.sqrt(file.ids.length);
    if (/^(?:main|program|application|app|server|bootstrap)$/i.test(base)) file.weight *= 2.5;
    if (!ui && /(?:^|\/)(?:static|assets|scripts|tools|\.[^/]+|public|resources|src-ui|web[_/]src|app\/hooks|presenters?|templates?|formatters?)(?:\/|$)|\.[jt]sx$/i.test(file.path)) file.weight *= 0.28;
    if (service.test(file.path)) file.weight *= unbound ? 2.5 : 1.2;
    if (!unbound && file.pathScore && /(?:^|\/)(?:services?|models?|server|backend|actions?|handlers?)\//i.test(file.path)) file.weight *= 1.3;
    if (file.boundary && ingress.test(file.path)) file.weight *= 1.6;
  }
}
