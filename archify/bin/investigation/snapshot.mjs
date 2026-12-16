import fs from 'node:fs';
import { FULL_SHA_RE, readBatchObjects, runGit } from '../../renderers/shared/repository-evidence.mjs';
import { parseRepositoryRemote } from '../../renderers/shared/repository-location.mjs';
import { sameEntry } from '../../renderers/shared/path-semantics.mjs';

function git(root, args) {
  const result = runGit(root, args);
  if (result.status !== 0) throw new Error('Cannot read local Git objects. Check --repo-root and HEAD.');
  return result.stdout.replace(/\n$/, '');
}

export function identity(directory) {
  const root = fs.realpathSync(directory);
  if (sameEntry(root, git(root, ['rev-parse', '--show-toplevel'])).status !== 'match') {
    throw new Error('Use the top-level checkout for --repo-root.');
  }
  const revision = git(root, ['rev-parse', '--verify', 'HEAD^{commit}']);
  if (!FULL_SHA_RE.test(revision)) throw new Error('A full 40-character Git commit is required.');
  const origin = runGit(root, ['remote', 'get-url', 'origin']);
  const url = origin.stdout.trim().replace(/^(https?:\/\/)[^/]*@/i, '$1');
  const location = parseRepositoryRemote(url, { authored: true });
  const repository = location ? { url: location.webUrl ?? url, revision } : null;
  if (location && !location.webUrl) {
    repository.link_mode = 'local-only';
  }
  return { root, revision, repository };
}

// Link presentation can change across releases. Keep the saved URL and
// local-only choice, but require the same transport-aware origin and commit.
export function matchesCheckout(session) {
  const current = identity(session.root);
  if (session.revision !== current.revision) return false;
  const saved = session.repository;
  if (!saved || !current.repository) return saved === current.repository;
  const remote = parseRepositoryRemote(saved.url, { authored: true });
  return saved.revision === current.revision && remote !== null
    && remote.identity === parseRepositoryRemote(current.repository.url, { authored: true })?.identity;
}

export function inSubtree(file, dir) {
  // path-contract-allow: git-path -- Compare case-sensitive POSIX keys within one Git tree.
  return dir === '.' || file.path.startsWith(dir + '/');
}

// Never follow Git symlinks, traverse submodules, apply filters or execute project code.
export function tree({ root, revision }) {
  const files = [];
  for (const row of git(root, ['ls-tree', '-rlz', '--full-tree', revision]).split('\0')) {
    const match = /^100(?:644|755) blob ([a-f0-9]{40}) +(\d+)\t(.+)$/.exec(row);
    if (!match) continue;
    const [, oid, size, path] = match;
    if (/[\\:\u0000-\u001f\u007f\ufffd]/u.test(path)
        || /(?:^|\/)(?:\.{1,2}|\.git|\.env[^/]*|\.npmrc|\.netrc|\.ssh|id_rsa|id_ed25519|[^/]*(?:credential|secret|private[-_]?key)[^/]*)(?:\/|$)|\.(?:pem|key|p12|pfx|jks)$/i.test(path)) continue;
    files.push({ path, oid, size: Number(size) });
  }
  return files;
}

export const source = /(?:^|\/)(?:Dockerfile(?:\.[^/]+)?|run|finish|compose|go\.mod)$|\.(?:[cm]?[jt]sx?|go|py|rs|java|cs|kt|cpp|cc|c|h|php|rb|swift|scala|ex|sh|sql|prisma|vue|svelte|proto|graphql|toml|ya?ml|md|json|csv|jsonl|txt|xml|conf)$/i;
export const excluded = /\.pb\.go$|_pb2\.py$|(?:^|\/)(?:proto|\.github)\/|(?:^|\/)test_|(?:^|\/)(?:vendor|node_modules|tests?|fixtures|dist|build|coverage|generated|__tests__|__mocks__|third_party)\/|(?:^|\/)(?:generated-|package-lock\.)|[._-](?:test|spec|min)\./i;

// Directory names are hints about relevance, never evidence of non-use.
const examples = /(?:^|\/)(?:examples?|demos?|prototypes?|storybook|stories|sandbox|playground)\//i;
export function auxiliaryPath(name, scope) {
  return examples.test(scope && scope !== '.' ? name.slice(scope.length + 1) : name);
}

export function requestedPath(session, file) {
  // A request for stories/models.sql must not also select models.sql.
  const question = session.question || '';
  let start = question.indexOf(file.path);
  while (start !== -1) {
    const before = question.slice(0, start).replace(/(?:^|\s)\.\/$/, '');
    if (!/[\w./-]$/.test(before) && !/^[\w/-]/.test(question.slice(start + file.path.length))) return true;
    start = question.indexOf(file.path, start + 1);
  }
  return session.entry?.some(value => {
    const key = value.replace(/^\.\//, '').replace(/\/$/, '');
    return file.path === key || inSubtree(file, key);
  });
}

// Keep exclusions inside a scope (e.g. generated output), while admitting
// explicitly requested paths and scopes. tree() always applies safety filters.
export function discoverable(session, file) {
  if (!excluded.test(file.path) || requestedPath(session, file)) return true;
  return session.scope && session.scope !== '.' && inSubtree(file, session.scope)
    && !excluded.test(file.path.slice(session.scope.length + 1));
}

export function words(query) {
  const glossary = {
    入口: 'main entry handler', 服务: 'service server', 路由: 'route router', 请求: 'request handler',
    处理: 'handle process', 存储: 'storage store', 保存: 'save insert', 写入: 'write insert update',
    数据库: 'database db', 队列: 'queue enqueue', 任务: 'task job worker', 失败: 'failure error',
    重试: 'retry', 返回: 'return response', 认证: 'auth login', 缓存: 'cache', 启动: 'start init',
    订阅: 'feed subscribe', 抓取: 'fetch crawl', 调度: 'schedule scheduler', 配置: 'config',
  };
  const aliases = Object.entries(glossary).filter(([key]) => query.includes(key)).map(([, value]) => value);
  query = [query, ...aliases, query.replace(/([a-z])([A-Z])/g, '$1 $2').replaceAll('_', ' ')].join(' ');
  return [...new Set(query.toLowerCase().match(/[a-z_$][\w$]{1,}|[\p{Script=Han}]{2,}/gu))]
    .filter(term => !/^(?:to|in|of|is|on|as|by|or|the|and|for|with|how|from|what|does|this|that|show|when|are)$/.test(term)).slice(0, 24);
}

export const captureBudget = 48 * 1024 * 1024, captureCount = 5000;

export function captureSources(session, candidates) {
  // Leave room for framing below cat-file's 64 MiB batch limit.
  let budget = captureBudget;
  const selected = candidates.filter((file, i) => {
    if (file.size > 16 * 1024 * 1024 || file.size > budget || i >= captureCount) {
      session.coverageGaps?.push(file.path + ': excluded by ' + (i >= captureCount ? 'file count' : 'size') + ' budget');
      return false;
    }
    budget -= file.size;
    return true;
  });
  const blobs = readBatchObjects(session.root, [...new Set(selected.map(file => file.oid))], true);
  if (!blobs) throw new Error('Cannot capture pinned Git blobs.');
  const sources = [];
  for (const file of selected) {
    const text = blobs.get(file.oid)?.content;
    if (text == null || /[\0\ufffd]/u.test(text)) {
      session.coverageGaps?.push(file.path + ': unreadable or unsupported encoding');
      continue;
    }
    sources.push({ ...file, text });
  }
  return sources;
}

export function readSources(session, files, query, exact) {
  const terms = words(query);
  const clauses = query.split(/[\n,;，；、。！？!?]+/u).filter(Boolean).slice(0, 32).map(words);
  const hits = (text, keys = terms) => keys.filter(term => text.includes(term)).length;
  const candidates = files.filter(file => exact ? file.path === exact
    : source.test(file.path) && (discoverable(session, file) || query.includes(file.path)));
  if (exact && (!candidates.length || !source.test(exact))) {
    throw new Error('Requested path is not an available pinned text source (16 MiB limit).');
  }
  for (const file of candidates) {
    file.explicit = query.includes(file.path) || Boolean(requestedPath(session, file));
    // path-contract-allow: git-path -- search names without changing Git entry identity.
    file.score = Number(file.explicit) * 1000 + hits(file.path.toLowerCase()) * 3 + Number(/(?:^|\/)(?:main|index|server|app|cli|handler)\./i.test(file.path));
    if (!file.explicit && auxiliaryPath(file.path, session.scope)) file.score -= 2;
    if (/\.(?:json|md)$/i.test(file.path)) file.score -= 2;
  }
  candidates.sort((a, b) => b.score - a.score);
  const ranked = [];
  for (const file of captureSources(session, candidates)) {
    const { text } = file;
    const lower = text.toLowerCase();
    const score = file.score + hits(lower) * 2;
    // path-contract-allow: git-path -- score each clause against a Git tree name.
    const scores = clauses.map(keys => hits(lower, keys) * 2 + hits(file.path.toLowerCase(), keys) * 3);
    ranked.push({ path: file.path, score, scores, explicit: file.explicit, text });
  }
  ranked.sort((a, b) => b.score - a.score);
  const priority = new Set(ranked.filter(s => s.explicit));
  const lists = clauses.map((_, i) => ranked.filter(s => s.scores[i]).sort((a, b) => b.scores[i] - a.scores[i]));
  for (let index = 0; index < 3; index++) {
    for (const list of lists) if (list[index]) priority.add(list[index]);
  }
  return { ranked: [...new Set([...priority, ...ranked])], terms, scanned: ranked.length, eligible: candidates.length };
}
