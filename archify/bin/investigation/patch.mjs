import { isDeepStrictEqual } from 'node:util';
import { NODE_COLLECTIONS } from '../../renderers/shared/node-collections.mjs';
import { RELATIONSHIP_COLLECTIONS } from '../../renderers/shared/diagram-semantics.mjs';
import { compileAnswers, fields, list, verifyCoverage } from './answers.mjs';
import { compactGraph, validateBuildHeader } from './compact.mjs';
import { inventory } from './inventory.mjs';
import { readBatchObjects } from '../../renderers/shared/repository-evidence.mjs';
import { graphs, defaults } from './draft.mjs';
import { excerpt } from './inspect.mjs';
import { matchesCheckout, inSubtree, tree, readSources } from './snapshot.mjs';
import { dataStages, sequenceMessages, transitionPath } from './graph-defaults.mjs';
import { validateSchema } from '../../renderers/shared/validator.mjs';

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function symbolCheck(value, sources, where) {
  const names = [...value.matchAll(/`([^`]+)`/g)].map(m => m[1]);
  for (const name of names) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp('(?<![\\w$])' + escaped + '(?![\\w$])');
    check(sources.some(e => pattern.test(e.text || '') || e.path === name), where + ' needs cited evidence for ' + name);
  }
}

async function verifiedSession(original) {
  const changed = 'Draft or committed evidence changed. Draft again.';
  check(matchesCheckout(original), changed);
  // The CLI has checked the file digest. Work on a copy so confirmations,
  // added ranges and grouping cannot mutate the next build's inputs.
  const session = structuredClone(original);
  const files = tree(session);
  const byPath = new Map(files.map(f => [f.path, f]));
  const ids = new Set(session.evidence.map(e => e.id));
  check(ids.size === session.evidence.length, changed);
  for (const row of session.candidate ? [...session.candidate.nodes, ...session.candidate.facts] : []) {
    check(row.evidence.length && row.evidence.every(id => ids.has(id)), changed);
    check(['inferred', 'observed', 'resolved-static-call'].includes(row.provenance), changed);
    if (graphs.includes(session.type) && row.id.startsWith('F')) check(row.provenance !== 'observed', changed);
    const inferred = row.provenance === 'inferred' || session.type === 'lifecycle'
      || (graphs.includes(session.type) && session.type !== 'architecture' && row.id.startsWith('F'));
    check(row.unverified === inferred, changed);
  }
  if (session.extraction && ['timeline', 'waterfall'].includes(session.type)) {
    // Tags can move independently of HEAD. Trace text is normalized from
    // JSON pointers, so compare the extracted rows instead of line slices.
    const fresh = { ...session, evidence: [], coverageGaps: [] };
    const scoped = files.filter(f => inSubtree(f, session.scope));
    await inventory(fresh, scoped);
    check(isDeepStrictEqual(JSON.parse(JSON.stringify(fresh.evidence)), session.evidence), changed);
  } else {
    const objects = new Set();
    for (const e of session.evidence) {
      if (e.kind === 'directory') {
        check(session.type === 'tree' && files.some(f => inSubtree(f, e.path)), changed);
        continue;
      }
      const file = byPath.get(e.path);
      check(file, changed);
      if (e.oid) check(session.type === 'tree' && file.oid === e.oid, changed);
      else objects.add(file.oid);
    }
    const blobs = readBatchObjects(session.root, [...objects], true);
    check(blobs, changed);
    for (const e of session.evidence) {
      if (e.oid || e.kind === 'directory') continue;
      const blob = blobs.get(byPath.get(e.path).oid);
      const lines = blob.lines ??= blob.content.replace(/(?:\r\n|\r|\n)$/, '').split(/\r\n?|\n/);
      const range = lines.slice(e.line - 1, e.end_line).join('\n');
      const text = e.text?.replace(/\r\n?/g, '\n');
      check(Number.isInteger(e.line) && Number.isInteger(e.end_line) && e.line >= 1 && e.end_line <= lines.length
        && e.end_line >= e.line && text && (session.extraction ? range.includes(text) : range === text), changed);
    }
  }
  return { session, files };
}

function citations(session, files) {
  const symbols = new Set(session.symbols);
  const originalIds = new Set(session.evidence.map(e => e.id));
  return (refs, row, previous) => {
    const sources = list(refs, row.id + ' evidence').map(ref => {
      check(typeof ref === 'string', 'Use evidence IDs or path:start-end.');
      const range = /^(.+):(\d+)-(\d+)$/.exec(ref);
      if (range) {
        const { ranked } = readSources(session, files, '', range[1]);
        check(ranked.length, 'Unreadable source ' + ref);
        ref = excerpt(session, ranked[0], Number(range[2]), Number(range[3]));
      } else check(originalIds.has(ref), 'Unknown evidence ' + ref);
      const source = session.evidence.find(e => e.id === ref);
      check(source, 'Unknown evidence ' + ref);
      return source;
    });
    const where = row.id ?? 'group';
    symbolCheck(JSON.stringify(row), sources, where);
    for (const item of [...(row.attributes || []), ...(row.methods || [])]) {
      // Implicit framework keys have no literal token. Only the unchanged
      // inferred field can be confirmed against its model declaration.
      if (item.name === 'id' && item.type === 'implicit' && previous?.unverified
          && previous.attributes?.includes(item) && previous.evidence.every(id => refs.includes(id))) continue;
      symbolCheck('`' + item.name + '`', sources, where);
    }
    const identifiers = [row.label, row.sublabel, row.name, row.detail, row.title].filter(Boolean).join(' ');
    for (const name of identifiers.match(/[A-Za-z_$][\w$]*/g) || []) {
      if (symbols.has(name)) symbolCheck('`' + name + '`', sources, where);
    }
    if (row.symbols) {
      for (const name of list(row.symbols, 'symbols')) {
        check(typeof name === 'string' && name.trim() && !name.includes('`'), 'Use literal symbol names.');
        symbolCheck('`' + name + '`', sources, where);
      }
    }
    return [...new Set(sources.map(e => e.id))];
  };
}

function nativeGraph(session, answers) {
  const { type, repository } = session;
  check(repository, 'A supported origin is required.');
  const nodes = answers.roles.map(row => {
    fields(row, ['id', 'label', 'detail', 'type', 'sublabel', 'evidence', ...(type === 'dataflow' ? ['lane'] : [])], 'node');
    const { evidence, ...node } = row;
    const sources = evidence.map(id => {
      const { path, line, end_line } = session.evidence.find(e => e.id === id);
      return { path, ...(line ? { line, end_line } : {}) };
    });
    return { type: type === 'lifecycle' ? 'active' : 'backend', ...node, sources };
  });
  const edges = answers.facts.map(row => {
    fields(row, ['id', 'label', 'detail', 'from', 'to', 'variant', 'evidence', ...(type === 'sequence' ? ['note'] : [])], 'fact');
    const { evidence, ...edge } = row;
    if (edge.detail) edge.citations = evidence.map(id => {
      const { path, line, end_line } = session.evidence.find(e => e.id === id);
      return { path, ...(line ? { line, end_line } : {}) };
    });
    return edge;
  });
  const meta = { title: answers.title, locale: answers.locale, output: type + '.html', quality_profile: 'showcase', repository };
  const base = { schema_version: 1, diagram_type: type, meta };
  if (type === 'sequence') return { ...base, participants: nodes, messages: sequenceMessages(nodes, edges) };
  if (type === 'lifecycle') return { ...base, schema_version: 3, states: nodes, transitions: edges,
    mainPath: answers.mainPath ?? transitionPath(nodes, edges) };
  return { ...base, ...dataStages(nodes, edges, answers.locale) };
}

function jsonPointerLines(text, pointer) {
  const tokens = pointer.slice(1).split('/').map(t => t.replace(/~1/g, '/').replace(/~0/g, '~'));
  let i = 0;
  const skip = () => { while (i < text.length && /\s/.test(text[i])) i++; };
  const str = () => {
    const start = i++;
    while (i < text.length && text[i] !== '"') i += text[i] === '\\' ? 2 : 1;
    return JSON.parse(text.slice(start, ++i));
  };
  function walk(depth, active) {
    skip();
    const start = i;
    let hit = null;
    if (text[i] === '"') str();
    else if (text[i] === '{') {
      i++;
      skip();
      while (i < text.length && text[i] !== '}') {
        const key = str();
        skip(); i++;
        const child = walk(depth + 1, active && depth < tokens.length && key === tokens[depth]);
        if (child) hit = child;
        skip(); if (text[i] === ',') { i++; skip(); }
      }
      i++;
    } else if (text[i] === '[') {
      i++;
      skip();
      for (let idx = 0; i < text.length && text[i] !== ']'; idx++) {
        const child = walk(depth + 1, active && depth < tokens.length && String(idx) === tokens[depth]);
        if (child) hit = child;
        skip(); if (text[i] === ',') { i++; skip(); }
      }
      i++;
    } else {
      while (i < text.length && !/[\s,\]}]/.test(text[i])) i++;
    }
    return active && depth === tokens.length ? [start, i] : hit;
  }
  const span = walk(0, true);
  if (!span) return null;
  const lineAt = pos => text.slice(0, pos).split(/\r\n?|\n/).length;
  return { start: lineAt(span[0]), end: lineAt(Math.max(span[0], span[1] - 1)) };
}

function gapLocation(gap, files) {
  let match = null;
  for (const { path } of files) {
    if (!gap.startsWith(path) || (match && path.length <= match.path.length)) continue;
    const rest = gap.slice(path.length);
    const line = /^:(\d+)\b/.exec(rest);
    if (line) match = { path, line: Number(line[1]) };
    else {
      const pointer = /^#(\/\S+)/.exec(rest);
      if (pointer) match = { path, pointer: pointer[1] };
    }
  }
  return match;
}

function verifyInventoryGaps(session, files, decisions, rows, confirmed) {
  const pending = new Set(session.coverageGaps);
  const evidence = new Map(session.evidence.map(e => [e.id, e]));
  check(Array.isArray(decisions), 'Use a gaps array for inventory coverage.');
  for (const decision of decisions) {
    fields(decision, ['gap', 'items', 'reason'], 'coverage gap');
    const { gap, items, reason } = decision;
    check(pending.delete(gap), 'Unknown or repeated coverage gap: ' + gap);
    if (items === undefined) {
      check(typeof reason === 'string' && reason.trim(), 'Supply an out-of-scope reason for ' + gap);
      continue;
    }
    check(reason === undefined, 'Choose sourced items or a reason for ' + gap);
    const location = gapLocation(gap, files);
    const sources = list(items, 'gap items').flatMap(id => {
      check(confirmed.has(id) && rows.has(id), 'Use confirmed delivered items for ' + gap);
      return rows.get(id).evidence.map(ref => evidence.get(ref));
    });
    if (location?.line) {
      // path-contract-allow: git-path -- A gap and its citation must share the exact committed Git key.
      check(sources.some(e => e.path === location.path && e.line <= location.line && e.end_line >= location.line),
        'Cite the source of the coverage gap: ' + gap);
    } else if (location?.pointer) {
      let span;
      const covers = e => {
        // path-contract-allow: git-path -- A gap and its citation must share the exact committed Git key.
        if (e.path !== location.path) return false;
        if (e.pointer === location.pointer) return true;
        if (!Number.isInteger(e.line) || !Number.isInteger(e.end_line)) return false;
        if (span === undefined) {
          const { ranked } = readSources(session, files, '', location.path);
          span = ranked.length ? jsonPointerLines(ranked[0].text, location.pointer) : null;
        }
        return Boolean(span && e.line <= span.start && e.end_line >= span.end);
      };
      check(sources.some(covers), 'Cite the source of the coverage gap: ' + gap);
    }
  }
  check(!pending.size, 'Incomplete inventory coverage. Resolve each gap in patch.gaps with sourced items or an out-of-scope reason: ' + [...pending].join('; '));
}

function normalizePatch(session, input) {
  const { type, extraction } = session;
  const native = ` Put native content in ${type}.json and run finalize ${type} ${type}.json ${type}.html --repo-root <repo> --quality showcase.`;
  const timing = type === 'waterfall' ? ['evidence', 'unit'] : type === 'timeline' ? ['evidence'] : [];
  const { schema_version, diagram_type, meta = {}, ...patch } = input ?? {};
  validateBuildHeader(session, { schema_version, diagram_type, meta });
  fields(input, ['schema_version', 'diagram_type', 'meta', 'title', 'locale', 'accept', 'change', 'reject', 'add',
    'split', 'group', 'order', 'coverage', 'gaps', 'mainPath', 'unit', 'evidence'], 'patch',
    ' Use "title" and "locale" at the patch root. Edit rows with "change" or "add" using IDs and evidence.' + native);
  fields(meta, ['title', 'locale', 'repository', 'quality_profile', 'output', ...timing], 'patch.meta',
    ' Use meta.title and meta.locale for the title and locale.' + native);
  check(meta.output === undefined || meta.output === type + '.html', 'Omit meta.output to use ' + type + '.html.' + native);
  check(meta.locale !== null, 'Use a language tag in meta.locale or omit it.');
  for (const key of ['title', 'locale', ...timing]) {
    if (!Object.hasOwn(meta, key)) continue;
    if (extraction && timing.includes(key)) {
      const expected = type === 'timeline' ? 'observed' : extraction[key];
      check(meta[key] === expected, `Omit meta.${key} or use the extracted value "${expected}".`);
      continue;
    }
    check(!Object.hasOwn(patch, key) || patch[key] === meta[key], `Conflicting meta.${key} and ${key}. Supply only one value.`);
    patch[key] = meta[key];
  }
  return patch;
}

// Clauses are author judgments, separate from the verifier's source checks.
// Older compact graphs have no decisions. Surface that uncertainty explicitly.
function briefDecisions({ type, coverage }, graph, decisions) {
  if (decisions !== undefined) fields(decisions, coverage.map(q => q.id), 'coverage');
  const ids = new Set([...graph[NODE_COLLECTIONS[type]], ...graph[RELATIONSHIP_COLLECTIONS[type]] ?? []].map(e => e.id));
  return coverage.map(({ id }) => {
    if (decisions === undefined) return { id, status: 'unresolved' };
    const value = decisions[id];
    if (Array.isArray(value)) {
      check(value.length && value.every(key => ids.has(key)), id + ' needs delivered node or relationship IDs.');
      return { id, status: 'answered', items: value };
    }
    fields(value, ['excluded', 'unresolved'], 'coverage.' + id);
    const [status] = Object.keys(value);
    check(Object.keys(value).length === 1 && typeof value[status] === 'string' && value[status].trim(),
      id + ' needs an exclusion or unresolved reason.');
    return { id, status, reason: value[status] };
  });
}

export async function compilePatch(original, patch) {
  check(original.draft, 'Use --patch with a draft session.');
  if (!original.candidate) {
    check(original.bookDigest && !original.extraction && graphs.includes(original.type) && patch?.meta,
      'Supply a compact graph with meta.title or write native ' + original.type + '.json and run finalize with --repo-root.');
  }
  const { session, files } = await verifiedSession(original);
  if (!session.candidate) {
    const { coverage, ...input } = patch;
    const candidate = compactGraph(session, input);
    return { candidate, briefCoverage: briefDecisions(session, candidate, coverage), omitted: [] };
  }
  patch = normalizePatch(session, patch);
  const { type, extraction } = session;
  if (patch.mainPath) check(['lifecycle', 'workflow'].includes(type), 'Remove mainPath. Only workflow and lifecycle patches use mainPath.');
  if (patch.unit) check(type === 'waterfall' && !extraction, 'Remove unit. Waterfall uses the unit from the trace.');
  if (patch.evidence) check(['waterfall', 'timeline'].includes(type) && !extraction, 'Remove evidence from the patch root. Cite sources in the evidence array of each edited row.');
  const graph = graphs.includes(type);
  const cite = citations(session, files);
  const rows = new Map([...session.candidate.nodes, ...session.candidate.facts].map(row => [row.id, row]));
  const touched = new Set();
  const confirmed = new Set();
  const boundaries = [];
  function existing(id) {
    check(rows.has(id) && !touched.has(id), 'Unknown or repeated ID ' + id);
    touched.add(id);
    return rows.get(id);
  }
  function edit(row, previous = {}) {
    const { id, evidence, symbols, ...changes } = row;
    check(/^[NF][1-9]\d*$/.test(id) && typeof id === 'string', 'Use N# or F# IDs.');
    check(!Object.hasOwn(changes, 'unverified') && !Object.hasOwn(changes, 'provenance'), 'Provenance is engine-owned.');
    const result = { ...previous, ...changes, id };
    const name = previous.unverified && previous.label === result.label ? previous.label.replace(/^calls /, '') : '';
    const names = /^[A-Za-z_$][\w$]*$/.test(name) && name !== 'imports' ? [name, ...(symbols ?? [])] : symbols;
    result.evidence = cite(evidence, { ...result, symbols: names }, previous);
    if (previous.unverified && !Object.keys(changes).length) {
      check(previous.evidence.some(ref => result.evidence.includes(ref))
        || result.evidence.some(ref => !original.evidence.some(e => e.id === ref)),
      'Confirm ' + id + ' with its own evidence or a verified source range.');
    }
    result.unverified = false;
    result.provenance = 'confirmed';
    rows.set(id, result);
    confirmed.add(id);
  }
  function add(row) {
    check(!rows.has(row.id) && !touched.has(row.id), 'Duplicate ID ' + row.id);
    edit(row);
    touched.add(row.id);
  }
  for (const entry of patch.accept ?? []) {
    const row = typeof entry === 'string' ? { id: entry } : entry;
    fields(row, ['id', 'evidence', 'symbols'], 'accept');
    const item = existing(row.id);
    if (item.unverified || row.evidence || row.symbols) edit(row, item);
  }
  for (const row of patch.change ?? []) edit(row, existing(row.id));
  for (const row of patch.reject ?? []) {
    fields(row, ['id', 'reason', 'evidence'], 'reject');
    existing(row.id);
    check(row.reason?.trim(), 'Supply a rejection reason.');
    cite(row.evidence, row);
    rows.delete(row.id);
  }
  for (const row of patch.split ?? []) {
    fields(row, ['id', 'into'], 'split');
    existing(row.id);
    check(row.into?.length >= 2, 'Split needs at least two sourced replacements.');
    rows.delete(row.id);
    for (const replacement of row.into) add(replacement);
  }
  for (const row of patch.add ?? []) add(row);
  const omitted = [];
  for (const [id, row] of rows) {
    if (row.unverified) { omitted.push(id); rows.delete(id); }
  }
  for (const group of patch.group ?? []) {
    fields(group, ['ids', 'label', 'evidence'], 'group');
    check(['architecture', 'workflow', 'dataflow'].includes(type), 'Unsupported grouping for ' + type);
    const evidence = cite(group.evidence, group);
    for (const id of list(group.ids, 'group IDs')) {
      check(rows.has(id) && id.startsWith('N'), 'Unknown group member ' + id);
      if (type !== 'architecture') Object.assign(rows.get(id), { lane: group.label,
        evidence: [...new Set([...rows.get(id).evidence, ...evidence])] });
    }
    if (type === 'architecture') boundaries.push({ kind: 'region', label: group.label, wraps: group.ids });
  }
  const order = patch.order ?? [];
  check(Array.isArray(order) && new Set(order).size === order.length && order.every(id => rows.has(id)), 'Order needs distinct delivered IDs.');
  const ordered = [...new Set([...order, ...rows.keys()])];
  const collect = prefix => ordered.filter(id => id.startsWith(prefix)).map(id => {
    const { unverified, provenance, ...row } = rows.get(id);
    return row;
  });
  const nodes = collect('N'), facts = collect('F');
  const nodeIds = new Set(nodes.map(row => row.id));
  for (const row of nodes) if (row.parent) check(nodeIds.has(row.parent), 'Missing parent ' + row.parent);
  for (const fact of facts) check(nodeIds.has(fact.from) && nodeIds.has(fact.to), 'Missing endpoint for ' + fact.id);
  if (graph && !facts.length) throw new Error('Supply a delivered fact with evidence. Unconfirmed items were omitted: ' + omitted.join(', '));
  if (!graph && extraction) verifyInventoryGaps(session, files, patch.gaps ?? [], rows, confirmed);
  else check(patch.gaps === undefined, 'Gap decisions require an extracted inventory.');
  const coverage = patch.coverage ?? (extraction && Object.fromEntries(session.coverage.map(q => [q.id, q.candidates.filter(id => rows.has(id))])));
  verifyCoverage(session.coverage, coverage, graph ? new Set(facts.map(f => f.id)) : nodeIds);
  for (const q of session.coverage) {
    if (q.text.includes('`')) {
      const evidence = new Set(coverage[q.id].flatMap(id => rows.get(id).evidence));
      symbolCheck(q.text, session.evidence.filter(e => evidence.has(e.id)), q.id);
    }
  }
  const { title, locale } = { ...defaults(session), ...patch };
  const answers = { title, locale, revision: session.revision, coverage };
  if (graph) {
    // Short edges without detail historically have no sources. Keep the caller declaration and
    // surface its delivered static call sites within the three-source limit.
    const sources = new Map(session.evidence.map(e => [e.id, e]));
    for (const fact of facts) {
      const originalFact = session.candidate.facts.find(row => row.id === fact.id);
      if (originalFact?.provenance !== 'resolved-static-call' || touched.has(fact.from)) continue;
      const caller = nodes.find(n => n.id === fact.from);
      const declaration = sources.get(caller.evidence[0]);
      const target = session.candidate.nodes.find(n => n.id === originalFact.to);
      const targetSource = target.evidence[0];
      for (const id of fact.evidence) {
        if (caller.evidence.length >= 3) break;
        if (id === targetSource && id !== fact.evidence[0]) continue;
        // path-contract-allow: git-path -- only cite sites from the caller's own Git entry.
        if (sources.get(id).path === declaration.path && !caller.evidence.includes(id)) caller.evidence.push(id);
      }
    }
    Object.assign(answers, { roles: nodes, facts });
    if (patch.mainPath) answers.mainPath = patch.mainPath;
  } else {
    answers.items = nodes;
    if (['erd', 'class'].includes(type)) answers.relationships = facts;
    else check(!facts.length, 'This type has no relationships.');
    if (type === 'timeline') answers.evidence = extraction ? 'observed' : patch.evidence;
    if (type === 'waterfall') Object.assign(answers, { evidence: extraction?.evidence ?? patch.evidence, unit: extraction?.unit ?? patch.unit });
  }
  const candidate = ['sequence', 'dataflow', 'lifecycle'].includes(type) ? nativeGraph(session, answers)
    : compileAnswers({ ...session, facts: [] }, answers);
  if (boundaries.length) candidate.boundaries = boundaries;
  validateSchema(type, candidate);
  return { candidate, answers, omitted, confirmed: [...confirmed], evidence: session.evidence };
}
