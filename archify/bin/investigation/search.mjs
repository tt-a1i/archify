import { architectureText, architectureWords, framing, naturalArchitecture, splitRequest, wiringWords } from './architecture-query.mjs';
import { components } from './boundaries.mjs';
import { traceRequests } from './dispatch.mjs';
import { locality } from './locality.mjs';
import { anchorScores, entrySeeds, hints } from './anchors.mjs';
import { tokens } from './repository-index.mjs';
import { auxiliaryPath, inSubtree } from './snapshot.mjs';

// Translate operational vocabulary, not proper names. Keep literal source
// identifiers as separate tokens so exact spellings outrank their parts.
const concepts = {
  服务: 'service server', 请求: 'request handler', 入口: 'entry main upload post', 调用: 'call client rpc', 通信: 'connect client broker',
  队列: 'queue enqueue', 工作流: 'workflow', 任务: 'task', 调度: 'schedule scheduled generate', 领取: 'poll fetch start started',
  提交: 'submit command', 推给: 'push dispatch add', 完成: 'complete completed', 超时: 'timeout timedout', 迟迟: 'timeout',
  离线: 'unavailable timeout', 粘性: 'sticky', 执行: 'execution execute', 处理: 'handle process', 事件: 'event', 历史: 'history',
  失败: 'failure failed fail', 重试: 'retry', 状态: 'state status', 终态: 'closed completed', 暂停: 'pause paused',
  操作: 'update', 进入: 'add start', 离开: 'close', 复制: 'replication replicate', 集群: 'cluster shard',
  存储: 'store storage', 存放: 'store storage', 入库: 'store save create', 写入: 'write save update add', 保存: 'save persist',
  持久化: 'persistence persist store', 数据库: 'database db', 查询: 'query list', 可见性: 'visibility', 配置: 'config settings',
  路由: 'route router', 启动: 'start init setup', 认证: 'auth login', 缓存: 'cache', 订阅: 'subscribe', 返回: 'return response',
  文档: 'document', 文件: 'file', 插件: 'plugin run', 跳过: 'skip check', 版本: 'version', 上传: 'upload post', 消费: 'consume consumer',
  解析: 'parser parse', 搜索: 'search', 检索: 'search', 索引: 'index search backend', 文本: 'text content', 元数据: 'metadata',
  日期: 'date', 标题: 'title', 分类: 'classify classifier match matching', 覆盖值: 'overrides override', 推断: 'infer suggest',
  进程: 'process worker task', 后台: 'background worker', 部署: 'deploy compose docker', 浏览器: 'browser websocket',
  实时: 'websocket channel', 可选: 'optional enabled', 外部: 'external client', 异步: 'async task', 分发: 'dispatch queue',
  注册: 'register registry', 迁移: 'migration migrations', 订阅者: 'subscriber', 发布: 'publish', 消息: 'message topic',
};
const stop = /^(the|and|for|with|from|how|show|this|that|what|are|does|or|to|by|on|at|as|an|of|is|in|it|diagram|draw)$/;
function query(text, natural) {
  if (natural) text = architectureText(text);
  if (/不必展开|可以不展开|无需展开|^exclude\b/i.test(text)) return new Set();
  const terms = new Set(tokens(text).filter(t => !stop.test(t)));
  if (natural) for (const word of wiringWords(text)) terms.add(word);
  for (const [key, values] of Object.entries(concepts)) {
    if (text.includes(key)) for (const value of values.split(' ')) terms.add(value);
  }
  return terms;
}

function traverse(docs, seeds, reverse, depth, scores, allowed) {
  const visited = new Set(seeds);
  let frontier = seeds;
  for (let hop = 1; hop <= depth; hop++) {
    const next = [];
    for (const id of frontier) {
      const doc = docs[id];
      const neighbors = (reverse ? doc.callers : doc.calls)?.map(edge => edge[0]) ?? [];
      if (!reverse && doc.hints) neighbors.push(...doc.hints);
      if (!reverse && doc.implementations) neighbors.push(...doc.implementations);
      for (const other of neighbors) {
        if (visited.has(other) || !allowed[docs[other].file]) continue;
        visited.add(other);
        scores[other] += (scores[id] * 0.45 + 3) / Math.sqrt(hop);
        next.push(other);
      }
    }
    frontier = next;
  }
}

export function search(index, session) {
  const { paths, docs, postings } = index;
  const coverage = session.coverage ?? [{ id: 'Q1', text: session.question }];
  const groups = session.hints ?? hints(session.terms, coverage);
  const allowed = paths.map(p => inSubtree(p, session.scope ?? '.'));
  const natural = naturalArchitecture(session);
  const clauses = coverage.map(q => query(q.text, natural));
  const [positive, negative = ''] = splitRequest(session.question);
  const literal = new Set(tokens(positive));
  const exclude = new Set(tokens(negative).filter(t => !literal.has(t)));
  // Keep the first topical clause distinct. Later mentions of authorization,
  // storage or notifications should not change the subject of the diagram.
  let subjects;
  if (natural) {
    const include = architectureWords(positive);
    if (negative) {
      for (const word of [...query(negative, true), ...architectureWords(negative)]) exclude.add(word);
      for (const word of [...query(positive, true), ...include, ...literal]) exclude.delete(word);
    }
    for (const [i, clause] of clauses.entries()) {
      const words = [...architectureWords(coverage[i].text)].filter(t => include.has(t));
      for (const word of words) clause.add(word);
      if (words.length) subjects ??= new Set(words);
    }
    const hint = groups.global.join(' ');
    for (const term of wiringWords(hint)) clauses[0].add(term);
    const hinted = architectureWords(hint);
    if (hinted.size) {
      subjects ??= hinted;
      for (const term of hinted) clauses[0].add(term);
    }
    // A project-specific noun may have no translation. Trust it if it
    // names a small set of files or declarations in the index.
    if (!subjects) {
      const wiring = wiringWords(positive);
      const names = [...literal].filter(t => {
        if (t.length < 4 || stop.test(t) || framing.test(t) || wiring.has(t) || !Object.hasOwn(postings, t)) return false;
        const hits = postings[t].split(',');
        return hits.length < docs.length / 10 && hits.some(code => (code & 192) && allowed[docs[code >>> 8].file]);
      });
      if (names.length) subjects = new Set(names);
    }
  }
  for (const clause of clauses) for (const t of exclude) clause.delete(t);
  const terms = new Set(clauses.flatMap(c => [...c]));
  const explicit = new Set();
  const question = [natural ? positive : session.question, ...groups.all].join(' ');
  const weight = paths.map(({ path }, i) => {
    if (!allowed[i]) return 0;
    if (question.includes(path)) { explicit.add(i); return 1; }
    if (tokens(path).some(t => exclude.has(t))) return 0.04;
    if (auxiliaryPath(path, session.scope)) return 0.5;
    if (/(?:mock|fake|generated|fixture|testdata|devcontainer|\be2e\b|_gen\.|\.gen\.|lock\.|migrations\/)/i.test(path)) return 0.04;
    if (session.type === 'architecture' && /(?:compose|dockerfile|settings|routes|consumer|server|backend)/i.test(path)) return 1.55;
    if (/\.(?:md|txt|json|xml|csv|yaml|yml)$/i.test(path)) return session.type === 'architecture' ? 0.65 : 0.12;
    return 1;
  });
  const n = docs.length;
  const docsPerFile = new Uint32Array(paths.length);
  for (const d of docs) docsPerFile[d.file]++;
  const sites = new Map();
  for (const [file, line, kind, literal] of index.sites) {
    if (!allowed[file]) continue;
    if (kind === 'boundary') {
      const [receiver, method] = literal.split('.');
      const role = tokens(receiver).some(t => terms.has(t) && t !== 'client');
      const action = tokens(method).filter(t => terms.has(t)).length;
      const score = (role ? 48 : 0) + (action ? 12 * action : 0);
      if (score && ['architecture', 'sequence'].includes(session.type)) {
        if (!sites.has(file)) sites.set(file, []);
        sites.get(file).push([line, score]);
      }
      continue;
    }
    const exact = literal && terms.has(literal.toLowerCase());
    if (!exact && (kind !== 'registration' || session.type !== 'architecture')) continue;
    if (!sites.has(file)) sites.set(file, []);
    sites.get(file).push([line, exact ? 32 : 4]);
  }
  const all = new Float64Array(n);
  const parts = clauses.map(() => new Float32Array(n));
  for (const term of terms) {
    if (!Object.hasOwn(postings, term)) continue;
    const list = postings[term].split(',');
    const idf = Math.min(5, Math.log(1 + (n - list.length + 0.5) / (list.length + 0.5)));
    const boost = literal.has(term) ? 1.5 : 1;
    const matching = parts.filter((_, i) => clauses[i].has(term));
    for (const code of list) {
      const id = code >>> 8, count = code & 63;
      const doc = docs[id];
      if (!weight[doc.file]) continue;
      const length = Math.min(4, (doc.end - doc.line + 1) / 32);
      const tf = count * 2.2 / (count + 1.2 * (0.5 + 0.5 * length));
      const score = idf * boost * (tf + (code & 128 ? 3 : 0) + (code & 64 ? 0.55 : 0));
      all[id] += score;
      for (const part of matching) part[id] += score;
    }
  }
  // Distinguish a specific operation in a brief from common component
  // names. A repeated, literal identifier is especially discriminative.
  const frequency = new Map();
  for (const word of tokens(positive)) frequency.set(word, (frequency.get(word) ?? 0) + 1);
  const focus = new Float32Array(n);
  const anchors = new Set();
  for (const [word, count] of frequency) {
    if (!Object.hasOwn(postings, word) || stop.test(word)) continue;
    const list = postings[word].split(',');
    if (list.length > n * 0.09 || list.length < 2) continue;
    anchors.add(word);
    for (const code of list) {
      const id = code >>> 8;
      const factor = (code & 128 ? 1 : 0) + Math.min(1, (code & 63) / 4);
      focus[id] += factor * Math.min(2, count) * Math.log(n / list.length);
    }
  }
  for (const term of tokens(groups.all.join(' '))) terms.add(term);
  const { boosts, matches } = anchorScores(index, groups, allowed, parts, coverage);
  const scores = new Float64Array(n);
  const best = parts.map(() => -1);
  const files = new Set();
  for (let i = 0; i < n; i++) {
    const doc = docs[i];
    if (!allowed[doc.file]) continue;
    const size = doc.end - doc.line + 1;
    const name = doc.name ?? '';
    const path = paths[doc.file].path;
    let relevance = 1 + Math.min(2, focus[i] / 6);
    if (/standby|speculative|legacy|deprecated|replicat|metric|telemetry/i.test(path + '/' + name)
        && !tokens(path + '/' + name).some(t => /standby|speculative|legacy|deprecated|replicat|metric|telemetry/.test(t) && terms.has(t))) relevance *= 0.22;
    let siteBoost = 0;
    for (const [line, score] of sites.get(doc.file) ?? []) {
      if (line >= doc.line && line <= doc.end) siteBoost = Math.max(siteBoost, score);
    }
    all[i] += siteBoost;
    if (session.type === 'architecture' && siteBoost >= 48) relevance *= 1.5;
    if (session.type === 'architecture' && /\/README\.md$/i.test(path) && tokens(path).some(t => literal.has(t))) {
      all[i] += 420;
    }
    if (size > 150) relevance *= 0.82;
    if (session.type === 'architecture' && /compose.*ya?ml$/i.test(path)) {
      // Prefer the deployment example covering the most collaborating services.
      all[i] += Math.min(100, docsPerFile[doc.file] * 10);
    }
    if (session.type === 'workflow' && anchors.size && !focus[i] && !explicit.has(doc.file)) relevance *= 0.7;
    if (session.type === 'workflow' && /state.machine|executor|generator|dispatcher/i.test(path) && focus[i]) relevance *= 1.65;
    if (session.type === 'sequence' && /event|retry/i.test(name) && focus[i]) relevance *= 1.45;
    if (session.type === 'sequence' && /timeout|cancel/i.test(name) && !terms.has('timeout') && !terms.has('cancel')) relevance *= 0.28;
    if (/^(?:create|convert).*response|^emit|^metric|^mock|^getis/i.test(name)) relevance *= 0.35;
    switch (session.type) {
      case 'architecture':
        if (/\/run$/.test(path)) all[i] += 38;
        if (/(?:\/run$|compose.*ya?ml$|settings\.py$|routes|routing|asgi)/i.test(path)) relevance *= 1.6;
        if (/register|provider|factory|connection|connect|post$|queue|consume|process|server|handler|shard|ownership|client/i.test(name)) relevance *= 1.4;
        if (/^(?:register.*(?:service|server|handler|route)|start$|main$)/i.test(name)) relevance *= 1.7;
        if (/\.(?:tsx?|jsx?)$/.test(path)) relevance *= 0.68;
        break;
      case 'lifecycle':
        if (/state|status|transition|current|revive|suppress|terminal|close|apply.*event/i.test(name)) relevance *= 2;
        if (/state|status|transition/i.test(name) && /update|set|validate/i.test(name)) relevance *= 1.8;
        break;
      case 'workflow':
        if (/^(?:run|able_to_run|execute.*task|process.*task|add.*task|schedule.*task)$/i.test(name)) relevance *= 1.8;
        if (/^(run|process|execute|schedule|add|dispatch|fail|poll|invoke|generate|current|pre_check)/i.test(name)) relevance *= 1.25;
        break;
      case 'dataflow':
        if (/index|store|override|match|add_or_update|build.*doc|write/i.test(name)) relevance *= 1.65;
        if (/^(?:run|.*store|.*override.*|.*signal.*|.*handler.*|.*add_or_update|.*writer.*)$/i.test(name)) relevance *= 1.6;
        break;
      case 'sequence':
        if (/respond|handle|retry|process|execute|generate|poll|invoke/i.test(name)) relevance *= 1.55;
        if (/retry|poll|started|complete|generate|schedule|process/i.test(name)) relevance *= 1.35;
        break;
    }
    if (exclude.size && tokens(name).some(t => exclude.has(t))) relevance *= 0.04;
    const factor = relevance * weight[doc.file] * (size < 3 ? 0.4 : size < 6 ? 0.7 : 1);
    scores[i] = all[i] * factor + Math.sqrt(boosts[i]) * 5 * Math.min(1.5, factor);
    if (doc.name && literal.has(doc.name.toLowerCase()) && doc.name.length > 3) scores[i] += 40 * weight[doc.file];
    if (explicit.has(doc.file)) {
      scores[i] += 30;
      if (!files.has(doc.file)) { scores[i] += 12; files.add(doc.file); }
    }
    for (let j = 0; j < parts.length; j++) {
      const part = parts[j];
      part[i] *= factor;
      if (part[i] > 0 && (best[j] < 0 || part[i] + scores[i] * 0.25 > part[best[j]] + scores[best[j]] * 0.25)) best[j] = i;
    }
  }
  const entries = entrySeeds(index, session, allowed, scores);
  const order = Array.from(scores.keys()).filter(i => scores[i] > 0);
  const compare = (a, b) => scores[b] - scores[a];
  order.sort(compare);
  const leaders = [];
  for (const pool of matches.values()) {
    const id = order.find(i => pool.get(i) >= 3);
    if (id !== undefined) leaders.push(id);
  }
  const seeds = [...new Set([...entries, ...order.slice(0, 6), ...best.filter(i => i >= 0), ...leaders])];
  for (const id of seeds) scores[id] *= 1.35;
  traverse(docs, seeds, false, 4, scores, allowed);
  traverse(docs, seeds, true, 2, scores, allowed);
  // Avoid filling the dossier with siblings from one class or package.
  const pool = Array.from(scores.keys()).filter(i => scores[i] > 0).sort(compare).slice(0, 600);
  const counts = new Map(), ranked = [];
  const diversity = session.type === 'architecture' ? 0.85 : session.type === 'lifecycle' ? 0.07 : 0.17;
  while (pool.length && ranked.length < 100) {
    let pick = 0, top = -1;
    for (const [i, id] of pool.entries()) {
      const value = scores[id] / (1 + (counts.get(docs[id].file) || 0) * diversity);
      if (value > top) { top = value; pick = i; }
    }
    const [id] = pool.splice(pick, 1);
    ranked.push(id);
    const file = docs[id].file;
    counts.set(file, (counts.get(file) || 0) + 1);
    if (/compose.*ya?ml$/i.test(paths[file].path)) {
      for (let i = pool.length - 1; i >= 0; i--) {
        const other = docs[pool[i]].file;
        if (file !== other && /compose.*ya?ml$/i.test(paths[other].path) && !explicit.has(other)) pool.splice(i, 1);
      }
    }
  }
  const result = { ranked: [...new Set([...entries, ...ranked])], scores, parts, clauses, allowed, terms, anchors, entries, exclude, subjects, natural };
  // Preserve a supplied path, entry or exact compound declaration as
  // the traversal seed instead of inferring an unrelated component.
  const subject = natural ? positive : session.question;
  const identifiers = new Set(subject.match(/[A-Za-z_]\w*/g));
  const concrete = entries.length || (natural && explicit.size)
    || docs.some(d => allowed[d.file] && identifiers.has(d.name) && /[a-z][_A-Z]/.test(d.name));
  const localOrder = !concrete && locality(index, session, result, groups, matches, natural ? architectureText(subject) : subject);
  if (localOrder) {
    result.focused = true;
    result.ranked = localOrder;
  } else if (natural && !concrete && n > 100) {
    return components(index, result);
  }
  if (session.type === 'sequence') result.ranked = traceRequests(index, result);
  return result;
}
