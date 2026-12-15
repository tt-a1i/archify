import { followups, nearby } from './followups.mjs';
import { readBatchObjects } from '../../renderers/shared/repository-evidence.mjs';
import { repositoryIndex, tokens } from './repository-index.mjs';
import { boundaries } from './boundaries.mjs';
import { search } from './search.mjs';
import { displayed, preview } from './preview.mjs';

const range = (path, line, end) => path + ':' + line + '-' + end;

// Use the index to select locations only. The text always comes from
// captured Git objects, never the worktree or a cached source excerpt.
export async function graphDraft(session) {
  const index = await repositoryIndex(session);
  const { paths, docs } = index;
  const results = search(index, session);
  const { ranked, scores, parts, terms, anchors, allowed, focused } = results;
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
  const overview = session.type === 'architecture';
  const crossings = overview && !focused ? boundaries(index, results, session.question) : [];
  const map = overview ? (await import('./breadth.mjs')).breadth(index, results, session) : null;
  const objects = new Set([...ids].map(id => paths[docs[id].file].oid));
  for (const { file } of crossings) objects.add(paths[file].oid);
  for (const file of map?.candidates ?? []) objects.add(paths[file].oid);
  if (session.type === 'lifecycle') {
    const families = (session.hints?.all ?? []).map(name => name.replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase())
      .filter(name => name.includes('_state_'));
    for (const family of families) {
      if (!Object.hasOwn(index.postings, family)) continue;
      for (const code of index.postings[family].split(',').slice(0, 50)) {
        const file = docs[code >>> 8].file;
        if (allowed[file]) objects.add(paths[file].oid);
      }
    }
  }
  const blobs = readBatchObjects(session.root, [...objects], true);
  if (!blobs) throw new Error('Cannot read pinned dossier sources.');
  const citations = new Map(), unresolved = new Map();
  function defer(id, reason) {
    const d = docs[id];
    if (citations.has(id) || !allowed[d.file]) return;
    const ref = range(paths[d.file].path, d.line, d.end);
    if (!unresolved.has(ref) || unresolved.get(ref).reason === 'additional match') unresolved.set(ref, { reason, symbol: d.qualified || d.name, expand: ref });
  }
  const seen = new Map(), linesById = new Map();
  const omitted = [];
  const reserve = Math.min(5000, crossings.length * 240);
  let budget = 35400 - reserve;
  if (map) {
    const wiringBudget = focused ? 1300 : docs.length > 60 ? 12500 : 3500;
    budget -= wiringBudget - map.gather(blobs, wiringBudget) + Buffer.byteLength(JSON.stringify(map.plan));
  }
  for (const id of ids) {
    const d = docs[id];
    const { path, oid } = paths[d.file];
    const blob = blobs.get(oid);
    const lines = blob.lines ??= blob.content.replace(/(?:\r\n|\r|\n)$/, '').split(/\r\n?|\n/);
    const text = lines.slice(d.line - 1, d.end).join('\n');
    if (!text.trim()) continue;
    const e = { id: 'E' + (session.evidence.length + 1), path, line: d.line, end_line: d.end, text };
    if (d.end - d.line >= 60 && (!focused || Buffer.byteLength(text) > 18000)) e.hits = (d.calls ?? []).map(c => c[1]);
    if (e.hits) {
      const rows = text.split('\n');
      const hits = [];
      for (const [i, row] of rows.entries()) {
        const words = new Set(tokens(row));
        const mentions = [...words].filter(w => terms.has(w));
        const score = mentions.reduce((sum, w) => sum + (anchors.has(w) ? 3 : 1), 0);
        if (i && score) hits.push({ line: e.line + i, score });
        if (/\b(?:config|settings|os\.Getenv|process\.env|getattr|reflect)\b/i.test(row)) e.hits.push(e.line + i);
      }
      // Keep the most specific branches together when even a skeleton
      // would consume much of the pack. Never silently bridge a gap.
      hits.sort((a, b) => b.score - a.score);
      const oversized = Buffer.byteLength(text) > 11000;
      if (overview) {
        for (const [i, row] of rows.entries()) {
          if (/\b\w*(?:client|store|queue|manager|backend)\.\w+\(/i.test(row)) e.hits.push(e.line + i);
        }
      }
      for (const hit of hits.slice(0, oversized ? 10 : 6)) {
        for (let n = hit.line - 2; n <= hit.line + 3; n++) e.hits.push(n);
      }
    }
    const view = preview(e);
    const cost = Buffer.byteLength(JSON.stringify(view));
    if (cost > Math.min(overview && !focused && docs.length > 100 ? 4200 : 18000, budget) || citations.size >= 45) {
      defer(id, 'additional match');
      continue;
    }
    const shown = seen.get(d.file) ?? new Set();
    const visible = displayed(view);
    if (visible.every(n => shown.has(n))) continue;
    if (visible.length < d.end - d.line + 1) omitted.push({ reason: 'omitted function lines', expand: range(path, d.line, d.end) });
    linesById.set(id, new Set(visible));
    for (const n of visible) shown.add(n);
    seen.set(d.file, shown);
    budget -= cost;
    citations.set(id, e);
    session.evidence.push(e);
  }
  const crossingIds = [];
  budget += reserve;
  for (const { file, line } of crossings) {
    if (seen.get(file)?.has(line)) continue;
    const { path, oid } = paths[file], blob = blobs.get(oid);
    const lines = blob.lines ??= blob.content.split(/\r\n?|\n/);
    const text = lines[line - 1];
    const row = { id: 'E' + (session.evidence.length + 1), path, line, end_line: line, text };
    const cost = Buffer.byteLength(JSON.stringify(row));
    if (!text || cost > budget) continue;
    budget -= cost;
    crossingIds.push(row.id);
    session.evidence.push(row);
  }
  const edges = new Map();
  for (const call of candidates) {
    if (!linesById.get(call.id)?.has(call.line) || !citations.has(call.target)) continue;
    const key = session.type === 'architecture' ? call.id + ':' + call.target : call;
    if (!edges.has(key) && edges.size < 7) edges.set(key, call);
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
      const key = /(?:settings\.|config\.|process\.env\.|os\.Getenv\(["'])([\w]+)/i.exec(row)?.[1];
      if (key && Object.hasOwn(index.postings, key.toLowerCase())) {
        for (const code of index.postings[key.toLowerCase()].split(',')) {
          const other = code >>> 8;
          const file = docs[other].file;
          if (other === id || !allowed[file] || !/config|settings|env/i.test(paths[file].path)) continue;
          defer(other, 'configuration for ' + key);
          break;
        }
      }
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
    const included = callers.filter(([caller, line]) => linesById.get(caller)?.has(line));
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
  for (const [fileId, line, kind, literal] of index.sites) {
    if (!seen.get(fileId)?.has(line)) continue;
    const id = [...citations.keys()].find(i => docs[i].file === fileId && linesById.get(i).has(line));
    const match = citations.get(id);
    if (match) sites.push({ kind, literal, line, evidence: match.id });
    if (sites.length === 8) break;
  }
  const handoffs = [];
  for (const [from, to, site, line] of index.dispatch) {
    if (!linesById.get(from)?.has(site.line) || !citations.has(to) || (line && !linesById.get(to).has(line))) continue;
    handoffs.push({ kind: site.kind, key: site.key, from: citations.get(from).id, line: site.line,
      to: citations.get(to).id, targetLine: line ?? docs[to].line, unverified: true });
    if (handoffs.length >= 6) break;
  }
  session.dossier = { clauses, handoffs, sites, architecture: map?.plan, possibleBoundaries: crossingIds, completeness, scope: 'Indexed static sites only. Runtime bindings, configuration and external writers are not established.' };
  const pending = [...unresolved.values()];
  const leads = pending.filter(row => row.reason !== 'additional match');
  const dynamic = leads.filter(row => row.reason === 'possible dispatch' || row.reason.startsWith('configuration for '));
  const related = focused ? nearby(index, ranked, seen) : map?.related ?? followups(session, index, results, citations, blobs, seen);
  const first = session.type === 'workflow' ? omitted.slice(0, 5) : session.type === 'dataflow' ? omitted.slice(0, 3) : [];
  const requests = [...new Set([...first, ...related, ...omitted.slice(0, 5), ...dynamic.slice(0, 2), ...pending.slice(0, 9), ...leads.slice(0, 3)])];
  session.unresolved = [...dispatch.slice(0, 4), ...requests.slice(0, session.type === 'lifecycle' ? 32 : 25)];
  return { nodes, facts };
}
