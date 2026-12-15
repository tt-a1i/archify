import { architectureWords, naturalArchitecture, splitRequest, wiringWords } from './architecture-query.mjs';
import { dispatchSites, linkDispatch } from './dispatch.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { containedBy } from '../../renderers/shared/path-semantics.mjs';
import { runGit } from '../../renderers/shared/repository-evidence.mjs';
import { captureBudget, captureCount, captureSources, excluded, inSubtree, source, tree, words } from './snapshot.mjs';

// Bump for tokenization, capture scope, adapter or index format changes.
const version = 'go7-py18-ts30-index8';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

export function tokens(value) {
  const result = [];
  for (const [word] of value.matchAll(/[A-Za-z][A-Za-z0-9_]{1,100}/g)) {
    const lower = word.toLowerCase();
    result.push(lower);
    const parts = word.split(/_+|(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/);
    if (parts.length > 1) for (const part of parts) if (part.length > 1) result.push(part.toLowerCase());
  }
  return result;
}

const registration = /\b(?:register\w*|handle\w*|route\w*|subscribe\w*|receiver|urlpatterns|path|router|listener|consumer|on_message)\b/i;
const boundary = /\b(\w*(?:Client|Store|Manager|Publisher|Producer|Queue|Backend|Connection)|requests|http|grpc|redis|db)\.(\w+)\s*\(/i;
const storage = /\b(?:insert\s+into|update|from|join|table|topic|queue|publish|subscribe|channel|db_table)\b/i;

// Scan all eligible committed blobs in bounded batches before limiting AST
// work. Only sparse query hits survive each batch. Exact identifiers and
// paths outrank fragments, with rare hits favored over common vocabulary.
function refine(session, inputs, gaps, aliases) {
  const entries = new Set(session.entry ?? []);
  const query = [session.question, ...session.terms ?? [], ...entries].join(' ');
  const terms = new Set([...tokens(query), ...words(query), ...aliases]);
  const frequency = new Map(), rows = [];
  let batch = [], size = 0;
  function flush() {
    if (!batch.length) return;
    for (const file of captureSources({ ...session, coverageGaps: gaps }, batch)) {
      const names = new Set(tokens(file.path));
      const hits = new Set([...names].filter(t => terms.has(t)));
      let explicit = entries.has(file.path) || query.includes(file.path);
      for (const [word] of file.text.matchAll(/[A-Za-z_][A-Za-z_0-9]{1,100}/g)) {
        if (entries.has(word)) explicit = true;
        for (const term of tokens(word)) if (terms.has(term)) hits.add(term);
      }
      for (const t of hits) frequency.set(t, (frequency.get(t) ?? 0) + 1);
      rows.push({ path: file.path, oid: file.oid, size: file.size, hits, names, explicit });
    }
    batch = [];
    size = 0;
  }
  for (const file of inputs) {
    if (!inSubtree(file, session.scope ?? '.')) continue;
    if (size + file.size > captureBudget || batch.length === captureCount) flush();
    batch.push(file);
    size += file.size;
  }
  flush();
  for (const row of rows) {
    row.score = row.explicit ? 1e6 : 0;
    for (const t of row.hits) row.score += (row.names.has(t) ? 3 : 1) * Math.log1p(rows.length / frequency.get(t));
  }
  rows.sort((a, b) => b.score - a.score);
  const top = rows.slice(0, 1200);
  for (const row of rows.slice(top.length)) gaps.push(row.path + ': coarse scan only');
  return top.map(({ path, oid, size }) => ({ path, oid, size }));
}

async function build(session, files, inputs, large, aliases) {
  const gaps = [];
  const selected = large ? refine(session, inputs, gaps, aliases) : inputs;
  const sources = captureSources({ ...session, coverageGaps: gaps }, selected);
  const paths = sources.map(s => ({ path: s.path, oid: s.oid }));
  const fileIds = new Map(paths.map((p, i) => [p.path, i]));
  const docs = [], postings = new Map(), declarations = new Map(), bindings = [], implementations = [];
  const imports = [], sites = [], endpoints = [];
  const { analyze } = await import('./bindings.mjs');
  for (const [lang, pattern] of [['go', /\.go$/], ['py', /\.py$/], ['ts', /\.[cm]?[jt]sx?$/]]) {
    const group = sources.filter(s => pattern.test(s.path));
    if (!group.length) continue;
    if (lang === 'go') {
      const dirs = new Set(group.map(s => path.posix.dirname(s.path)));
      const siblings = files.filter(f => f.path.endsWith('.go') && !f.path.endsWith('_test.go')
        && !fileIds.has(f.path) && dirs.has(path.posix.dirname(f.path)));
      const extra = captureSources({ ...session, coverageGaps: gaps }, siblings);
      const complete = new Set(extra.map(s => s.path));
      const partial = new Set(siblings.filter(f => !complete.has(f.path)).map(f => path.posix.dirname(f.path)));
      group.push(...extra, ...sources.filter(s => /(^|\/)go\.mod$/.test(s.path)));
      for (const dir of partial) gaps.push(dir + ': incomplete Go package skipped');
      for (let i = group.length - 1; i >= 0; i--) if (partial.has(path.posix.dirname(group[i].path))) group.splice(i, 1);
    }
    try {
      const facts = await analyze(group, lang);
      for (const file of facts.parseErrors) gaps.push(file + ': parse error');
      for (const d of facts.declarations) {
        if (!fileIds.has(d.file) || !d.name) continue;
        if (!declarations.has(d.file)) declarations.set(d.file, []);
        declarations.get(d.file).push(d);
      }
      bindings.push(...facts.calls);
      implementations.push(...facts.implementations ?? []);
      for (const edge of facts.imports) {
        if (fileIds.has(edge.from) && fileIds.has(edge.to)) imports.push([fileIds.get(edge.from), edge.line, fileIds.get(edge.to)]);
      }
    } catch (error) {
      gaps.push(lang + ' bindings unavailable: ' + (error.code || 'capture failed'));
    }
  }

  // The document number is shared by term postings, forward and reverse
  // edges and implementation links. Never persist source bodies.
  const definitions = new Map(), byFile = [];
  const key = (file, line, name) => file + ':' + line + ':' + name;
  for (const [file, src] of sources.entries()) {
    const lines = src.text.replace(/(?:\r\n|\r|\n)$/, '').split(/\r\n?|\n/);
    for (const site of dispatchSites(src.path, lines)) endpoints.push({ ...site, file });
    const local = byFile[file] = [];
    const pathWords = new Set(tokens(src.path));
    function add(line, end, name, qualified) {
      const id = docs.length;
      const doc = { file, line, end, name, qualified };
      docs.push(doc);
      local.push(id);
      const counts = new Map();
      for (const term of tokens(lines.slice(line - 1, end).join('\n'))) counts.set(term, (counts.get(term) || 0) + 1);
      const title = new Set(tokens(qualified || name || ''));
      const terms = new Set([...counts.keys(), ...title, ...pathWords]);
      for (const term of terms) {
        if (!postings.has(term)) postings.set(term, []);
        // Low byte stores capped frequency and field matches.
        const flags = (title.has(term) ? 128 : 0) + (pathWords.has(term) ? 64 : 0);
        postings.get(term).push(id * 256 + flags + Math.min(63, counts.get(term) ?? 0));
      }
      if (name) definitions.set(key(src.path, line, name), id);
    }
    let start = 1;
    function windows(end) {
      while (start <= end) {
        add(start, Math.min(start + 29, end));
        start = Math.min(start + 30, end + 1);
      }
    }
    const decls = (declarations.get(src.path) ?? []).sort((a, b) => a.line - b.line || (b.endLine ?? 0) - (a.endLine ?? 0));
    for (const d of decls) {
      if (d.line > lines.length || d.endLine > lines.length || (!d.endLine && d.line < start)) continue;
      windows(d.line - 1);
      add(d.line, d.endLine ?? d.line, d.name, d.qualname !== d.name ? d.qualname : undefined);
      start = Math.max(start, (d.endLine ?? d.line) + 1);
    }
    windows(lines.length);
    for (const [i, text] of lines.entries()) {
      if (text.length > 4000) continue;
      const crossing = boundary.exec(text);
      if (crossing) sites.push([file, i + 1, 'boundary', crossing[1] + '.' + crossing[2]]);
      const hook = registration.test(text);
      if (!hook && !storage.test(text)) continue;
      const literal = text.match(/['"`]([\w./:-]{2,100})['"`]/)?.[1] ?? text.match(/\b(?:into|update|from|join|table)\s+([\w.]+)/i)?.[1];
      if ((literal && !/^\s*(from|import)\b/.test(text)) || (hook && text.includes('('))) sites.push([file, i + 1, hook ? 'registration' : 'storage', literal]);
    }
  }
  // Dynamic Python dispatch remains a lead. Link registry entries to
  // qualified methods only when both the class and invocation occur.
  const methods = new Map();
  for (const [id, doc] of docs.entries()) {
    if (!doc.qualified || !paths[doc.file].path.endsWith('.py')) continue;
    const owner = doc.qualified.split('.')[0];
    if (!methods.has(owner)) methods.set(owner, new Map());
    const group = methods.get(owner);
    if (!group.has(doc.name)) group.set(doc.name, []);
    group.get(doc.name).push(id);
  }
  for (const doc of docs) {
    if (!paths[doc.file].path.endsWith('.py') || !doc.name) continue;
    const src = sources[doc.file];
    const lines = src.lines ??= src.text.split(/\r\n?|\n/);
    const text = lines.slice(doc.line - 1, doc.end).join('\n');
    const owners = new Set(text.match(/\b[A-Z][\w]+/g));
    if (doc.qualified) owners.add(doc.qualified.split('.')[0]);
    const members = new Set([...text.matchAll(/\.(\w+)/g)].map(m => m[1]));
    for (const owner of owners) {
      const group = methods.get(owner);
      if (!group) continue;
      for (const member of members) {
        for (const id of group.get(member) ?? []) (doc.hints ??= []).push(id);
      }
    }
  }
  for (const call of bindings) {
    const target = definitions.get(key(call.target.file, call.target.line, call.target.name));
    if (target === undefined) continue;
    const caller = byFile[fileIds.get(call.file)]?.findLast(i => docs[i].line <= call.line && docs[i].end >= call.line);
    if (caller === undefined) continue;
    (docs[caller].calls ??= []).push([target, call.line, call.resolution === 'go-interface-method' ? 1 : 0]);
    (docs[target].callers ??= []).push([caller, call.line]);
  }
  for (const { method, implementation } of implementations) {
    const target = implementation.method;
    if (!target) continue;
    const src = definitions.get(key(method.file, method.line, method.name));
    const dest = definitions.get(key(target.file, target.line, method.name));
    if (src !== undefined && dest !== undefined) (docs[src].implementations ??= []).push(dest);
  }
  // Parse only the requested posting lists on a warm read.
  const dispatch = linkDispatch(docs, byFile, endpoints);
  return { paths, docs, sites, imports, dispatch, gaps, eligible: inputs.length,
    postings: Object.fromEntries([...postings].map(([term, list]) => [term, list.join(',')])) };
}

export async function repositoryIndex(session, directory = process.env.ARCHIFY_INDEX_CACHE) {
  const start = performance.now();
  const sha = runGit(session.root, ['rev-parse', '--verify', session.revision + '^{tree}']).stdout.trim();
  if (!/^[a-f0-9]{40}$/.test(sha)) throw new Error('No pinned Git tree.');
  const dir = directory || path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'archify', 'index');
  const files = tree(session);
  const inputs = files.filter(f => source.test(f.path) && !excluded.test(f.path));
  const large = inputs.length > captureCount || inputs.reduce((sum, f) => sum + f.size, 0) > captureBudget;
  // A narrow AST sample depends on the search vocabulary. Full-tree
  // indexes are query independent and retain their existing cache keys.
  const aliases = [];
  if (large && naturalArchitecture(session)) {
    const request = [splitRequest(session.question)[0], ...session.terms ?? []].join(' ');
    aliases.push(...architectureWords(request), ...wiringWords(request));
  }
  const key = large ? hash(JSON.stringify([session.scope, session.question, session.terms, session.entry, ...aliases])) : 'all';
  const file = path.join(dir, [sha, version, key, process.platform, process.arch].join('-'));
  const safe = path.isAbsolute(dir) && containedBy(session.root, dir).status === 'different';
  let index;
  if (safe) {
    try {
      const bytes = fs.readFileSync(file);
      const payload = bytes.subarray(64);
      if (hash(payload) === bytes.toString('ascii', 0, 64)) index = JSON.parse(payload);
    } catch { /* Missing or interrupted cache. Rebuild from Git. */ }
  }
  const hit = Boolean(index);
  if (!index) {
    index = await build(session, files, inputs, large, aliases);
    if (safe && !index.gaps.some(g => g.includes('bindings unavailable'))) {
      const temp = file + '.' + randomUUID();
      try {
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
        const payload = JSON.stringify(index);
        fs.writeFileSync(temp, hash(payload) + payload, { mode: 0o600, flag: 'wx' });
        fs.renameSync(temp, file);
      } catch { fs.rmSync(temp, { force: true }); }
    }
  }
  session.search = { scanned: large ? inputs.filter(f => inSubtree(f, session.scope ?? '.')).length : index.paths.length, refined: index.paths.length, eligible: index.eligible, tree: sha, version, hit,
    indexMs: Math.round(performance.now() - start) };
  if (session.type === 'architecture') index.assemblyFiles = files;
  return index;
}
