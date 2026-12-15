import path from 'node:path';
import { analyze } from './bindings.mjs';
import { excerpt } from './inspect.mjs';
import { captureSources, readSources, words } from './snapshot.mjs';

function goPackages(matches, session, files) {
  const packages = new Map();
  for (const source of matches) {
    const dir = path.posix.dirname(source.path);
    if (!packages.has(dir)) packages.set(dir, []);
    packages.get(dir).push(source);
  }
  const selected = [];
  let budget = 2 * 1024 * 1024;
  for (const group of packages.values()) {
    if (budget <= 0 && !group.some(s => s.explicit)) continue;
    selected.push(...group);
    for (const source of group) budget -= source.text.length;
  }
  // Files filtered from search (including generated declarations) still
  // participate in typing. Never resolve calls against a truncated package.
  const dirs = new Set(selected.map(s => path.posix.dirname(s.path)));
  const known = new Set(selected.map(s => s.path));
  const missing = files.filter(f => f.path.endsWith('.go') && !f.path.endsWith('_test.go')
    && dirs.has(path.posix.dirname(f.path)) && !known.has(f.path));
  const extra = captureSources(session, missing);
  const captured = new Set(extra.map(s => s.path));
  for (const file of missing) {
    if (!captured.has(file.path)) {
      dirs.delete(path.posix.dirname(file.path));
      session.coverageGaps.push(file.path + ': incomplete Go package skipped');
    }
  }
  return [...selected, ...extra].filter(s => dirs.has(path.posix.dirname(s.path)));
}

async function analyzeRanked(ranked, session, files) {
  const gaps = session.coverageGaps;
  const searchable = new Set(ranked.map(s => s.path));
  const calls = [], declarations = [], imports = [];
  for (const [lang, pattern] of [['go', /\.go$/], ['py', /\.py$/], ['ts', /\.[cm]?[jt]sx?$/]]) {
    let budget = 500000;
    const matches = ranked.filter(s => pattern.test(s.path));
    const sources = lang === 'go' ? goPackages(matches, session, files) : matches.slice(0, 40).filter(s => {
      if (s.explicit) return true;
      if (s.text.length > budget) {
        gaps.push(s.path + ': binding size budget (text searched)');
        return false;
      }
      budget -= s.text.length;
      return true;
    });
    if (!sources.length) continue;
    const manifest = ranked.find(s => s.path === 'go.mod');
    if (lang === 'go' && manifest) sources.push(manifest);
    try {
      const result = await analyze(sources, lang);
      calls.push(...result.calls.filter(c => searchable.has(c.file) && searchable.has(c.target.file)));
      declarations.push(...result.declarations);
      imports.push(...result.imports.filter(e => searchable.has(e.from) && searchable.has(e.to)));
    } catch (error) {
      gaps.push(lang + ' bindings unavailable: ' + (error.code || 'capture failed'));
    }
  }
  return { calls, declarations, imports };
}

// Captured parser locations use the exact case-sensitive Git tree key.
function sameSource(a, b) {
  return a === b;
}

export async function graphDraft(session, files) {
  const { question, terms, type, coverageGaps } = session;
  const query = [question, ...terms].join('\n');
  const { ranked, scanned, eligible } = readSources(session, files, query);
  session.search = { scanned, eligible };

  const { calls, declarations, imports } = await analyzeRanked(ranked, session, files);
  const sources = new Map(ranked.map(s => [s.path, s]));
  const keys = words(query);
  const score = text => keys.filter(key => text.toLowerCase().includes(key)).length;
  const nodes = [], facts = [];
  session.symbols = [...new Set(declarations.map(d => d.name).filter(Boolean))];
  const ids = new Map();
  function cite(file, line) {
    const source = sources.get(file);
    if (!source || !line) return;
    const lines = source.lines ??= source.text.replace(/(?:\r\n|\r|\n)$/, '').split(/\r\n?|\n/);
    if (lines[line - 1] === undefined || lines[line - 1].length > 4000) return;
    const fn = owner(file, line);
    if (fn && fn.endLine <= lines.length) {
      let entry = session.evidence.find(e => sameSource(e.path, file) && e.line === fn.line && e.end_line === fn.endLine);
      if (!entry) {
        entry = { id: 'E' + (session.evidence.length + 1), path: file, line: fn.line, end_line: fn.endLine,
          text: lines.slice(fn.line - 1, fn.endLine).join('\n') };
        session.evidence.push(entry);
      }
      if (fn.endLine - fn.line >= 60) (entry.hits ??= []).push(line);
      return entry.id;
    }
    const start = Math.max(1, line - 4), end = Math.min(lines.length, line + 4);
    if (lines.slice(start - 1, end).join('\n').length > 4500) return excerpt(session, source, line, line);
    return excerpt(session, source, start, end);
  }
  function node(file, line, label, inferred = false) {
    const key = JSON.stringify([file, line, label]);
    if (ids.has(key)) return ids.get(key);
    const evidence = cite(file, line);
    if (!evidence) return;
    const id = 'N' + (nodes.length + 1);
    const unverified = inferred || type === 'lifecycle';
    nodes.push({ id, label, evidence: [evidence], provenance: unverified ? 'inferred' : 'observed', unverified,
      ...(type === 'workflow' ? { lane: file } : {}) });
    ids.set(key, id);
    return id;
  }
  function edge(from, to, label, evidence, resolved = false) {
    if (!from || !to || !evidence.every(Boolean)) return;
    const unverified = !resolved || type !== 'architecture';
    facts.push({ id: 'F' + (facts.length + 1), from, to, label, evidence: [...new Set(evidence)],
      provenance: resolved ? 'resolved-static-call' : 'inferred', unverified });
  }
  const owners = new Map();
  for (const d of declarations.filter(d => d.endLine).sort((a, b) => b.line - a.line)) {
    if (!owners.has(d.file)) owners.set(d.file, []);
    owners.get(d.file).push(d);
  }
  const owner = (file, line) => owners.get(file)?.find(d => d.line <= line && d.endLine >= line);
  function caller(file, line) {
    const d = owner(file, line);
    return d ? node(file, d.line, d.name) : node(file, 1, file);
  }
  const priority = new Map(ranked.map((s, i) => [s.path, i]));
  const weight = c => score(c.target.name + ' ' + owner(c.file, c.line)?.name) * 20 - priority.get(c.file);
  const explicit = ranked.filter(s => s.explicit);
  const entryFiles = explicit.filter(s => /\.(?:py|go|[cm]?[jt]sx?)$/.test(s.path));
  const inScope = file => !entryFiles.length || sources.get(file)?.explicit;
  const ordered = calls.filter(c => inScope(c.file)).map(call => ({ call, score: weight(call) })).sort((a, b) => b.score - a.score);
  // A caller may invoke the same helper on many branches. Preserve each
  // site in the ledger while reserving candidate slots for other callers.
  const distinct = new Map();
  for (const { call } of ordered) {
    const key = type === 'architecture'
      ? JSON.stringify([call.file, owner(call.file, call.line)?.line, call.target.file, call.target.line])
      : call;
    if (!distinct.has(key)) distinct.set(key, { ...call, sites: [] });
    distinct.get(key).sites.push(call.line);
  }
  const selected = [...distinct.values()].slice(0, 10);
  if (distinct.size > selected.length) coverageGaps.push('Additional static calls outside candidate budget.');
  for (const call of selected.slice()) {
    const next = calls.find(c => sameSource(c.file, call.target.file) && owner(c.file, c.line)?.line === call.target.line);
    if (next && !selected.some(c => sameSource(c.file, next.file) && c.line === next.line)) selected.push({ ...next, sites: [next.line] });
  }
  selected.sort((a, b) => priority.get(a.file) - priority.get(b.file) || a.line - b.line);
  for (const { file, line, target, sites } of selected) {
    edge(caller(file, line), node(target.file, target.line, target.name), 'calls ' + target.name,
      [...sites.map(site => cite(file, site)), cite(target.file, target.line)], true);
  }
  for (const { from, to, line } of imports.filter(e => inScope(e.from)).slice(0, 3)) {
    edge(node(from, 1, from), node(to, 1, to), 'imports', [cite(from, line), cite(to, 1)]);
  }
  const writeCall = /\b((?:save|write|insert|update|publish|enqueue|send|persist)\w*)\s*\(/i;
  for (const source of (explicit.length ? explicit : ranked).slice(0, 12)) {
    const file = source.path;
    const lines = source.text.split(/\r\n?|\n/);
    const best = lines.map((text, i) => ({ line: i + 1, score: score(text) })).sort((a, b) => b.score - a.score)[0];
    if (!source.explicit && !best.score && nodes.length) continue;
    const d = declarations.filter(d => sameSource(d.file, file) && score(d.name)).sort((a, b) => score(b.name) - score(a.name))[0];
    if (d) node(file, d.line, d.name);
    else if (!session.evidence.some(e => sameSource(e.path, file))) node(file, best.line, file);
    const write = lines.findIndex((text, i) => writeCall.test(text) && !/\b(?:def|func|function)\b/.test(text)
      && !calls.some(c => sameSource(c.file, file) && c.line === i + 1));
    if (write < 0 || facts.length >= 12) continue;
    const label = lines[write].match(writeCall)[1];
    edge(caller(file, write + 1), node(file, write + 1, label, true), label, [cite(file, write + 1)]);
  }
  return { nodes, facts };
}
