import { readBatchObjects } from '../../renderers/shared/repository-evidence.mjs';
import { repositoryIndex } from './repository-index.mjs';
import { search } from './search.mjs';
import { displayed, preview } from './preview.mjs';

const range = (path, line, end) => path + ':' + line + '-' + end;

// Use the index to select locations only. The text always comes from
// captured Git objects, never the worktree or a cached source excerpt.
export async function graphDraft(session) {
  const index = await repositoryIndex(session);
  const { paths, docs } = index;
  const { ranked, scores, parts, explicit, allowed } = search(index, session);
  if (!allowed.some(Boolean)) throw new Error('No committed sources in scope.');
  session.coverageGaps.push(...index.gaps);
  const names = new Map();
  for (const [id, d] of docs.entries()) {
    if (!allowed[d.file] || !d.name) continue;
    if (!names.has(d.name)) names.set(d.name, []);
    names.get(d.name).push(id);
  }
  session.symbols = [...names.keys()];
  const ids = new Set(ranked.slice(0, 100));
  // Small projects still expose bound calls even with an unfamiliar brief.
  if (docs.length <= 60) for (const [id, doc] of docs.entries()) if (allowed[doc.file]) ids.add(id);
  const candidates = [];
  for (const id of ids) {
    const doc = docs[id];
    for (const [target, line, dynamic] of doc.calls ?? []) {
      if (!allowed[docs[target].file]) continue;
      candidates.push({ id, target, line, dynamic, weight: scores[id] + scores[target] });
    }
  }
  candidates.sort((a, b) => b.weight - a.weight);
  for (const call of candidates.slice(0, 12)) ids.add(call.target);
  const blobs = readBatchObjects(session.root, [...new Set([...ids].map(id => paths[docs[id].file].oid))], true);
  if (!blobs) throw new Error('Cannot read pinned dossier sources.');
  const citations = new Map(), unresolved = new Map();
  function defer(id, reason) {
    const d = docs[id];
    if (citations.has(id) || !allowed[d.file]) return;
    const ref = range(paths[d.file].path, d.line, d.end);
    if (!unresolved.has(ref) || unresolved.get(ref).reason === 'additional match') unresolved.set(ref, { reason, symbol: d.qualified || d.name, expand: ref });
  }
  const seen = new Map();
  let budget = 34400;
  for (const id of ids) {
    const d = docs[id];
    const { path, oid } = paths[d.file];
    const blob = blobs.get(oid);
    const lines = blob.lines ??= blob.content.replace(/(?:\r\n|\r|\n)$/, '').split(/\r\n?|\n/);
    const text = lines.slice(d.line - 1, d.end).join('\n');
    if (!text.trim()) continue;
    const e = { id: 'E' + (session.evidence.length + 1), path, line: d.line, end_line: d.end, text };
    if (d.end - d.line >= 60) e.hits = (d.calls ?? []).map(c => c[1]);
    const view = preview(e);
    const cost = Buffer.byteLength(JSON.stringify(view));
    if (cost > Math.min(10500, budget) || citations.size >= 45) {
      defer(id, 'additional match');
      continue;
    }
    const shown = seen.get(d.file) ?? new Set();
    const visible = displayed(view);
    if (visible.every(n => shown.has(n))) continue;
    for (const n of visible) shown.add(n);
    seen.set(d.file, shown);
    budget -= cost;
    citations.set(id, e);
    session.evidence.push(e);
  }
  const edges = new Map();
  for (const call of candidates) {
    if (!citations.has(call.id) || !citations.has(call.target)) continue;
    const key = session.type === 'architecture' ? call.id + ':' + call.target : call;
    if (!edges.has(key) && edges.size < 7) edges.set(key, { ...call, lines: [] });
    edges.get(key)?.lines.push(call.line);
  }
  const nodes = [], facts = [], nodeIds = new Map();
  function node(id) {
    if (nodeIds.has(id)) return nodeIds.get(id);
    const doc = docs[id], evidence = citations.get(id);
    const unverified = session.type === 'lifecycle';
    const key = 'N' + (nodes.length + 1);
    nodes.push({ id: key, label: doc.name || evidence.path, evidence: [evidence.id],
      provenance: unverified ? 'inferred' : 'observed', unverified,
      ...(session.type === 'workflow' ? { lane: evidence.path } : {}) });
    nodeIds.set(id, key);
    return key;
  }
  function edge(id, target, label, resolved) {
    const evidence = [...new Set([citations.get(id).id, citations.get(target).id])];
    facts.push({ id: 'F' + (facts.length + 1), from: node(id), to: node(target), label, evidence,
      provenance: resolved ? 'resolved-static-call' : 'inferred', unverified: !resolved || session.type !== 'architecture' });
  }
  for (const { id, target, dynamic } of edges.values()) {
    if (!citations.has(id) || !citations.has(target)) continue;
    edge(id, target, 'calls ' + docs[target].name, !dynamic);
  }
  if (candidates.length > edges.size) session.coverageGaps.push('Additional static calls outside candidate budget.');
  const dispatch = [], completeness = [];
  for (const [id, e] of citations) {
    const d = docs[id];
    if (nodes.length < 3) node(id);
    for (const [i, row] of e.text.split('\n').entries()) {
      if (!/\b(?:config|settings|os\.Getenv|process\.env|getattr|reflect)\b/i.test(row)) continue;
      const line = e.line + i;
      dispatch.push({ reason: 'runtime binding or configuration', at: range(e.path, line, line), evidence: e.id });
      break;
    }
    for (const other of [...d.implementations ?? [], ...d.hints ?? []]) {
      if (!allowed[docs[other].file]) continue;
      if (!citations.has(other)) defer(other, 'possible dispatch');
      else if (facts.length < 10 && other !== id) edge(id, other, 'possible ' + docs[other].name, false);
    }
    for (const [to, line, dynamic] of d.calls ?? []) {
      if (dynamic) dispatch.push({ reason: 'interface dispatch', at: range(e.path, line, line), evidence: e.id });
      if (!citations.has(to)) defer(to, 'callee');
    }
    if (!d.name || completeness.length >= 8) continue;
    const callers = (d.callers ?? []).filter(([caller]) => allowed[docs[caller].file]);
    const included = callers.filter(([caller]) => citations.has(caller));
    completeness.push({ symbol: d.qualified || d.name, definition: e.id, sameName: names.get(d.name).length,
      staticSites: callers.length, included: included.length, callers: [...new Set(included.map(([caller]) => citations.get(caller).id))] });
    for (const [caller] of callers) if (!citations.has(caller)) defer(caller, 'caller');
  }
  // Imports are tentative dependencies, never observed runtime behavior.
  for (const [from, line, to] of index.imports) {
    if (facts.length >= 10) break;
    const src = [...citations.keys()].find(i => docs[i].file === from && docs[i].line <= line && docs[i].end >= line);
    const dst = [...citations.keys()].find(i => docs[i].file === to);
    if (src !== undefined && dst !== undefined && src !== dst) edge(src, dst, 'imports', false);
  }
  const clauses = {};
  for (const [i, q] of (session.coverage ?? []).entries()) {
    clauses[q.id] = [...citations.keys()].filter(id => parts[i][id] > 0)
      .sort((a, b) => parts[i][b] - parts[i][a]).slice(0, 6).map(id => citations.get(id).id);
  }
  const sites = [];
  for (const [file, line, kind, literal] of index.sites) {
    if (!seen.get(file)?.has(line)) continue;
    const match = [...citations.values()].find(e => e.path === paths[file].path && e.line <= line && e.end_line >= line);
    if (match) sites.push({ kind, literal, line, evidence: match.id });
    if (sites.length === 8) break;
  }
  session.dossier = { clauses, sites, completeness, scope: 'Indexed static sites only. Runtime bindings, configuration and external writers are not established.' };
  const pending = [...unresolved.values()];
  const leads = pending.filter(row => row.reason !== 'additional match');
  session.unresolved = [...dispatch.slice(0, 4), ...new Set([...pending.slice(0, 12), ...leads.slice(0, 6)])];
  return { nodes, facts };
}
