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
  const repository = location ? { url, revision } : null;
  if (location && (location.protocol !== 'https:' || !location.provider || location.endpoint !== 'standard')) {
    repository.link_mode = 'local-only';
  }
  return { root, revision, repository };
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

const source = /\.(?:[cm]?[jt]sx?|go|py|rs|java|cs|kt|cpp|cc|c|h|php|rb|swift|scala|ex|sh|sql|prisma|vue|svelte|proto|graphql|toml|ya?ml|md|json|csv|jsonl|txt|xml|conf)$/i;
const excluded = /(?:^|\/)(?:vendor|node_modules|tests?|fixtures|dist|build|coverage|generated|__tests__|third_party)\/|(?:^|\/)(?:generated-|package-lock\.)|[._-](?:test|spec|min)\./i;

export function words(query) {
  return [...new Set(query.toLowerCase().match(/[a-z_$][\w$]{2,}|[\p{Script=Han}]{2,}/gu))]
    .filter(term => !/^(?:the|and|for|with|how|from|what|does|this|that|show|when|are)$/.test(term)).slice(0, 24);
}

export function readSources(session, files, query, exact) {
  const terms = words(query);
  const hits = text => terms.filter(term => text.includes(term)).length;
  const candidates = files.filter(file => exact ? file.path === exact
    : source.test(file.path) && !excluded.test(file.path) && file.size <= 256 * 1024);
  if (exact && (!candidates.length || candidates[0].size > 2 * 1024 * 1024 || !source.test(exact))) {
    throw new Error('Requested path is not an available pinned text source (2 MiB limit).');
  }
  for (const file of candidates) {
    // path-contract-allow: git-path -- score literal search terms against Git names only.
    file.score = hits(file.path.toLowerCase()) * 3 + Number(/(?:^|\/)(?:main|index|server|app|cli|handler)\./i.test(file.path));
    if (/\.(?:json|md)$/i.test(file.path)) file.score -= 2;
  }
  candidates.sort((a, b) => b.score - a.score);
  let budget = 20 * 1024 * 1024;
  const selected = candidates.slice(0, 5000).filter(file => {
    if (file.size > budget) return false;
    budget -= file.size;
    return true;
  });
  const blobs = readBatchObjects(session.root, [...new Set(selected.map(file => file.oid))], true);
  if (!blobs) throw new Error('Cannot capture pinned Git blobs.');
  const ranked = [];
  for (const file of selected) {
    const text = blobs.get(file.oid)?.content;
    if (!text || /[\0\ufffd]/u.test(text)) continue;
    const lower = text.toLowerCase();
    const score = file.score + hits(lower) * 2;
    ranked.push({ path: file.path, score, text });
  }
  ranked.sort((a, b) => b.score - a.score);
  return { ranked, terms, scanned: ranked.length, eligible: candidates.length };
}
