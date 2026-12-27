import { architectureWords, naturalArchitecture, splitRequest, wiringWords } from './architecture-query.mjs';
import { dispatchSites, linkDispatch } from './dispatch.mjs';
import { spawnSync } from 'node:child_process';
import { cliEnv } from '../cli/runtime.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { containedBy } from '../../renderers/shared/path-semantics.mjs';
import { runGit } from '../../renderers/shared/repository-evidence.mjs';
import { captureBudget, captureCount, captureSources, discoverable, inSubtree, requestedPath, source, tree, words } from './snapshot.mjs';

// Bump for tokenization, capture scope, adapter or index format changes.
const version = 'go7-py18-ts30-index11';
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
      let explicit = requestedPath(session, file) || query.includes(file.path);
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

// Metadata is independent of the ranked sample. Each Go invocation gets
// one module root and complete packages, never an unrelated parent module.
function goModules(session, files, selected, fileIds) {
  const gaps = session.coverageGaps;
  const dirs = new Set(selected.map(f => path.posix.dirname(f.path)));
  const siblings = files.filter(f => f.path.endsWith('.go') && !f.path.endsWith('_test.go')
    && !fileIds.has(f.path) && dirs.has(path.posix.dirname(f.path)));
  const extra = captureSources(session, siblings);
  const complete = new Set(extra.map(s => s.path));
  const partial = new Set(siblings.filter(f => !complete.has(f.path)).map(f => path.posix.dirname(f.path)));
  for (const dir of partial) gaps.push(dir + ': incomplete Go package skipped');

  const manifests = new Map(files.filter(f => path.posix.basename(f.path) === 'go.mod')
    .map(f => [path.posix.dirname(f.path), f]));
  const groups = new Map();
  let missing = false;
  for (const file of [...selected, ...extra]) {
    let dir = path.posix.dirname(file.path);
    if (partial.has(dir)) continue;
    while (dir !== '.' && !manifests.has(dir)) dir = path.posix.dirname(dir);
    if (!manifests.has(dir)) {
      missing = true;
      continue;
    }
    if (!groups.has(dir)) groups.set(dir, []);
    groups.get(dir).push(file);
  }
  if (missing) gaps.push('go bindings unavailable: missing go.mod');
  const metadata = captureSources(session, [...groups.keys()].map(dir => manifests.get(dir)));
  return metadata.map(manifest => {
    const dir = path.posix.dirname(manifest.path);
    const prefix = dir === '.' ? '' : dir + '/';
    const sources = [manifest, ...groups.get(dir)].map(f => ({ path: f.path.slice(prefix.length), text: f.text }));
    return { prefix, sources };
  });
}

async function build(session, files, inputs, large, aliases, target) {
  const gaps = [];
  const selected = large ? refine(session, inputs, gaps, aliases) : inputs;
  const sources = captureSources({ ...session, coverageGaps: gaps }, selected);
  const paths = sources.map(s => ({ path: s.path, oid: s.oid }));
  const fileIds = new Map(paths.map((p, i) => [p.path, i]));
  const docs = [], postings = new Map(), declarations = new Map(), bindings = [], implementations = [];
  const imports = [], sites = [], endpoints = [];
  const { analyze } = await import('./bindings.mjs');
  async function collect(lang, group, prefix = '') {
    try {
      const facts = await analyze(group, lang, target);
      for (const file of facts.parseErrors) gaps.push(prefix + file + ': parse error');
      for (const d of facts.declarations) {
        const file = prefix + d.file;
        if (!fileIds.has(file) || !d.name) continue;
        if (!declarations.has(file)) declarations.set(file, []);
        declarations.get(file).push(d);
      }
      for (const call of facts.calls) bindings.push({ ...call, file: prefix + call.file,
        target: { ...call.target, file: prefix + call.target.file } });
      for (const { method, implementation } of facts.implementations ?? []) {
        if (implementation.method) implementations.push({ prefix, method, target: implementation.method });
      }
      for (const edge of facts.imports) {
        const from = fileIds.get(prefix + edge.from), to = fileIds.get(prefix + edge.to);
        if (from !== undefined && to !== undefined) imports.push([from, edge.line, to]);
      }
    } catch (error) {
      gaps.push(lang + ' bindings unavailable: ' + prefix + (error.code || 'capture failed'));
    }
  }
  const go = sources.filter(s => s.path.endsWith('.go'));
  if (go.length) {
    for (const { sources, prefix } of goModules({ ...session, coverageGaps: gaps }, files, go, fileIds)) {
      await collect('go', sources, prefix);
    }
  }
  for (const [lang, pattern] of [['py', /\.py$/], ['ts', /\.[cm]?[jt]sx?$/]]) {
    const group = sources.filter(s => pattern.test(s.path));
    if (group.length) await collect(lang, group);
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
  for (const { prefix, method, target } of implementations) {
    const src = definitions.get(key(prefix + method.file, method.line, method.name));
    const dest = definitions.get(key(prefix + target.file, target.line, method.name));
    if (src !== undefined && dest !== undefined) (docs[src].implementations ??= []).push(dest);
  }
  // Parse only the requested posting lists on a warm read.
  const dispatch = linkDispatch(docs, byFile, endpoints);
  return { paths, docs, sites, imports, dispatch, gaps, eligible: inputs.length,
    postings: Object.fromEntries([...postings].map(([term, list]) => [term, list.join(',')])) };
}

// The adapter builds its helper for the host, then selects files for the
// requested target. Its tags are fixed and it disables GOFLAGS and GOENV.
function goContext(env) {
  const command = process.env.ARCHIFY_GO || 'go';
  const sdk = spawnSync(command, ['version'], { encoding: 'utf8', timeout: 10000,
    env: { ...process.env, GOENV: 'off', GOTOOLCHAIN: 'local', GOWORK: 'off', GOFLAGS: '', GOOS: '', GOARCH: '' } });
  return { command, version: sdk.stdout?.trim(), target: {
    goos: env.GOOS || process.env.GOOS, goarch: env.GOARCH || process.env.GOARCH,
  } };
}

export async function repositoryIndex(session, directory, env = cliEnv()) {
  const start = performance.now();
  const sha = runGit(session.root, ['rev-parse', '--verify', session.revision + '^{tree}']).stdout.trim();
  if (!/^[a-f0-9]{40}$/.test(sha)) throw new Error('No pinned Git tree.');
  const dir = directory || env.ARCHIFY_INDEX_CACHE || path.join(env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'archify', 'index');
  const files = tree(session);
  const scope = session.scope ?? '.';
  const inputs = files.filter(f => inSubtree(f, scope) && source.test(f.path) && discoverable(session, f));
  const large = inputs.length > captureCount || inputs.reduce((sum, f) => sum + f.size, 0) > captureBudget;
  // Only coarse samples depend on vocabulary. Explicit paths may also
  // change which otherwise excluded files are admitted to a small index.
  const aliases = [];
  if (large && naturalArchitecture(session)) {
    const request = [splitRequest(session.question)[0], ...session.terms ?? []].join(' ');
    aliases.push(...architectureWords(request), ...wiringWords(request));
  }
  const go = inputs.some(f => f.path.endsWith('.go')) ? goContext(env) : undefined;
  const query = large ? [session.question, session.terms, session.entry, ...aliases] : undefined;
  const key = hash(JSON.stringify([scope, inputs.map(f => f.path), query, go]));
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
    index = await build(session, files, inputs, large, aliases, go?.target);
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
  session.search = { scanned: large ? inputs.length : index.paths.length, refined: index.paths.length, eligible: index.eligible, tree: sha, version, hit,
    indexMs: Math.round(performance.now() - start) };
  if (session.type === 'architecture') index.assemblyFiles = files;
  return index;
}
