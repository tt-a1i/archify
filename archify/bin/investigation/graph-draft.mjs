import { analyze } from './bindings.mjs';
import { excerpt } from './inspect.mjs';
import { readSources, words } from './snapshot.mjs';

async function analyzeRanked(ranked, gaps) {
  const calls = [], declarations = [], imports = [];
  for (const [lang, pattern] of [['go', /\.go$/], ['py', /\.py$/], ['ts', /\.[cm]?[jt]sx?$/]]) {
    let budget = 500000;
    const sources = ranked.filter(s => pattern.test(s.path)).slice(0, 40).filter(s => {
      if (s.text.length > budget) return false;
      budget -= s.text.length;
      return true;
    });
    if (!sources.length) continue;
    const manifest = ranked.find(s => s.path === 'go.mod');
    if (lang === 'go' && manifest) sources.push(manifest);
    try {
      const result = await analyze(sources, lang);
      calls.push(...result.calls);
      declarations.push(...result.declarations);
      imports.push(...result.imports);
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
  if (scanned < eligible) coverageGaps.push('Source budget or unsupported encoding excluded files.');
  const { calls, declarations, imports } = await analyzeRanked(ranked, coverageGaps);
  const sources = new Map(ranked.map(s => [s.path, s]));
  const keys = words(query);
  const score = text => keys.filter(key => text.toLowerCase().includes(key)).length;
  const nodes = [], facts = [];
  const ids = new Map();
  function cite(file, line) {
    const source = sources.get(file);
    if (!source || !line) return;
    const lines = source.lines ??= source.text.replace(/(?:\r\n|\r|\n)$/, '').split(/\r\n?|\n/);
    if (lines[line - 1] === undefined || lines[line - 1].length > 4000) return;
    const existing = session.evidence.find(e => sameSource(e.path, file) && line >= e.line && line <= e.end_line);
    if (existing) return existing.id;
    const size = session.evidence.length < 4 ? 35 : 9;
    const start = Math.max(1, Math.min(lines.length - size + 1, line - 3));
    const end = Math.min(lines.length, start + size - 1);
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
  const owners = declarations.filter(d => d.endLine).sort((a, b) => b.line - a.line);
  const owner = (file, line) => owners.find(d => sameSource(d.file, file) && d.line <= line && d.endLine >= line);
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
