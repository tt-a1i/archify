import path from 'node:path';
import { spanStatus, traceInventory } from './traces.mjs';
import { runGit } from '../../renderers/shared/repository-evidence.mjs';
import { discoverable, requestedPath, inSubtree, readSources, words } from './snapshot.mjs';

function directories(files, session, add) {
  const paths = new Set(['.']);
  for (const file of files) {
    let dir = path.posix.dirname(file.path);
    while (!paths.has(dir)) {
      paths.add(dir);
      dir = path.posix.dirname(dir);
    }
  }
  const terms = words(session.coverage.map(q => q.text).join(' '));
  // path-contract-allow: git-path -- case-insensitive search ranks tree names without folding directory identity.
  const score = dir => Number(terms.some(term => dir.toLowerCase().includes(term))) * 10 - dir.split('/').length;
  const ranked = [...paths].sort((a, b) => score(b) - score(a));
  const ids = new Map();
  function include(dir) {
    if (ids.has(dir)) return ids.get(dir);
    const parent = dir === '.' ? undefined : include(path.posix.dirname(dir));
    const label = dir === '.' ? path.basename(session.root) : path.posix.basename(dir);
    const id = add({ label, ...(parent ? { parent } : {}) }, { path: dir, kind: 'directory' });
    ids.set(dir, id);
    return id;
  }
  for (const dir of ranked) {
    if (ids.size >= 60) break;
    include(dir);
  }
  return { source: 'Git directories', total: paths.size };
}

function releases(sources, session, add) {
  const limit = session.draft ? Infinity : 40;
  const result = runGit(session.root, ['for-each-ref', '--merged=' + session.revision, '--sort=-creatordate',
    '--format=%(refname:strip=2)%09%(objectname)%09%(creatordate:iso-strict)', 'refs/tags']);
  if (result.status) throw new Error('Cannot inspect reachable Git tags.');
  const tags = new Map();
  for (const row of result.stdout.trim().split('\n')) {
    const [name, oid, at] = row.split('\t');
    if (name && at) tags.set(name.replace(/^v/, ''), { name, oid, at });
  }
  const seen = new Set();
  for (const source of sources) {
    for (const [index, text] of source.text.split(/\r?\n/).entries()) {
      const match = /^#{1,5}\s+(?:Release\s+)?\[?v?(\d[\w.+-]*)\]?\s*[-–—( ]*\s*(\d{4}-\d{2}-\d{2})/i.exec(text);
      if (!match || seen.has(match[1])) continue;
      const [, version, day] = match;
      seen.add(version);
      add({ title: version, at: day + 'T12:00:00Z', detail: 'Date only · noon UTC' },
        { path: source.path, line: index + 1, end_line: index + 1, text, ...(tags.has(version) ? { tag: tags.get(version) } : {}) });
      if (seen.size >= limit) break;
    }
  }
  for (const [version, tag] of tags) {
    if (seen.size >= limit) break;
    if (seen.has(version)) continue;
    seen.add(version);
    add({ title: tag.name, at: tag.at, detail: 'Git tag · creator date' }, { path: '.', tag });
  }
  return { source: 'Dated CHANGELOG headings and reachable tags', tagCount: tags.size };
}

function timings(sources, add, gaps) {
  for (const source of sources) {
    let trace;
    try { trace = JSON.parse(source.text); } catch { continue; }
    if (!['us', 'ms', 's'].includes(trace?.unit) || !Array.isArray(trace.spans) || !trace.spans.length) continue;
    const spans = trace.spans;
    const ids = new Map(spans.map((span, i) => [span?.id, 'I' + (i + 1)]));
    if (spans.length > 60 || ids.size !== spans.length || spans.some(s => typeof s?.name !== 'string' || !s.name || !s.id
        || !Number.isFinite(s.start) || Number.isFinite(s.end) === Number.isFinite(s.duration)
        || (s.parent !== undefined && !ids.has(s.parent)))) continue;
    for (const [index, span] of spans.entries()) {
      const { name, start, end, duration, parent, service } = span;
      const pointer = '/spans/' + index;
      const status = spanStatus(span.status, source.path, pointer, gaps);
      add({ name, start, ...(end !== undefined ? { end } : { duration }), ...(service ? { service } : {}),
        ...(status !== undefined ? { status } : {}), ...(parent !== undefined ? { parent: ids.get(parent) } : {}) },
      { path: source.path, pointer, text: JSON.stringify({ id: span.id, name, start, end, duration, parent, service, status: status ?? (span.status === null ? null : undefined) }) });
    }
    return { source: source.path, unit: trace.unit, evidence: trace.evidence === 'measured' ? 'measured' : 'illustrative' };
  }
}

async function classes(sources, add, link, gaps) {
  const { default: ts } = await import('../../modules/code-analysis/vendor/typescript.cjs');
  const names = new Map();
  const pending = [];

  for (const file of gaps ? sources : sources.slice(0, 12)) {
    const source = ts.createSourceFile(file.path, file.text, ts.ScriptTarget.Latest, true);
    if (source.parseDiagnostics.length) {
      const line = source.getLineAndCharacterOfPosition(source.parseDiagnostics[0].start ?? 0).line + 1;
      gaps?.push(file.path + ':' + line + ' parse error');
      continue;
    }
    for (const node of source.statements) {
      if (!(ts.isClassDeclaration(node) || ts.isInterfaceDeclaration(node)) || !node.name) continue;
      const start = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
      const end = source.getLineAndCharacterOfPosition(node.end).line + 1;
      const text = node.getText(source);
      if (!gaps && (text.length > 6000 || end - start >= 100 || pending.length >= 24)) continue;
      const kind = ts.isInterfaceDeclaration(node) ? 'interface' : node.modifiers?.some(m => m.kind === ts.SyntaxKind.AbstractKeyword) ? 'abstract' : 'class';
      const item = { kind, label: node.name.text, attributes: [], methods: [] };
      for (const member of node.members) {
        const name = member.name?.getText(source) || (ts.isConstructorDeclaration(member) ? 'constructor' : null);
        const skipped = () => gaps?.push(file.path + ':' + (source.getLineAndCharacterOfPosition(member.getStart(source)).line + 1) + ' unsupported member');
        if (!name) { skipped(); continue; }
        const flags = ts.getCombinedModifierFlags(member);
        const data = { name: name + (member.questionToken ? '?' : '') };
        if (flags & ts.ModifierFlags.Static) data.static = true;
        if (flags & ts.ModifierFlags.Private || name.startsWith('#')) data.visibility = 'private';
        if (flags & ts.ModifierFlags.Protected) data.visibility = 'protected';
        if (flags & ts.ModifierFlags.Public) data.visibility = 'public';
        if (ts.isPropertyDeclaration(member) || ts.isPropertySignature(member)) {
          if (member.type) data.type = member.type.getText(source);
          item.attributes.push(data);
        } else if (ts.isMethodDeclaration(member) || ts.isMethodSignature(member) || ts.isConstructorDeclaration(member)) {
          data.parameters = member.parameters.map(p => p.getText(source)).join(', ');
          if (member.type) data.returns = member.type.getText(source);
          item.methods.push(data);
        } else skipped();
      }
      const id = add(item, { path: file.path, line: start, end_line: end, text });
      // Avoid name-only cross-module bindings.
      names.set(file.path + ':' + item.label, id);
      pending.push({ id, file: file.path, start, clauses: node.heritageClauses });
    }
  }
  for (const { id, file, start, clauses } of pending) {
    for (const clause of clauses || []) {
      for (const type of clause.types) {
        const to = names.get(file + ':' + type.expression.getText());
        if (!to) gaps?.push(file + ':' + start + ' unresolved base ' + type.expression.getText());
        if (to) link({ from: id, to, kind: clause.token === ts.SyntaxKind.ImplementsKeyword ? 'realization' : 'inheritance' });
      }
    }
  }
  return { source: 'JS/TS top-level declarations and same-file heritage' };
}

const filters = {
  timeline: /(?:^|\/)(?:changelog|changes|releases)(?:\.md)?$/i,
  waterfall: /\.json$/i,
  class: /\.[cm]?[jt]sx?$/i,
  erd: /\.(?:sql|prisma)$/i,
};

export async function inventory(session, files) {
  const items = [], links = [];
  // A later schema can force manual mode. Only publish evidence after all groups succeed.
  const pending = [...session.evidence];
  const shared = new Map();
  function add(item, source) {
    const id = 'I' + (items.length + 1);
    const evidence = [source].flat().map(entry => {
      // Inherited model declarations share the same source object.
      if (shared.has(entry)) return shared.get(entry);
      const id = 'E' + (pending.length + 1);
      shared.set(entry, id);
      pending.push({ id, ...entry });
      return id;
    });
    items.push({ id, ...item, evidence });
    return id;
  }
  const link = relation => links.push({ ...relation, evidence: items.find(item => item.id === relation.from).evidence });
  let extraction;
  if (session.draft) {
    extraction = await draftInventory(session, files, add, link, items);
  } else if (session.type === 'tree') extraction = directories(files, session, add);
  else {
    const question = session.coverage.map(q => q.text).join(' ');
    let candidates = files.filter(file => filters[session.type].test(file.path));
    let migrationCandidates = [];
    if (session.type === 'erd') {
      const explicit = candidates.filter(file => requestedPath({ question, entry: session.entry }, file));
      if (explicit.length) {
        if (explicit.some(file => /\.sql$/i.test(file.path))) {
          migrationCandidates = candidates.filter(file => /\.sql$/i.test(file.path) && !explicit.includes(file)
            && discoverable(session, file) && inSubtree(file, session.scope || '.'));
        }
        candidates = explicit;
      }
    }
    const { ranked } = readSources(session, candidates, question);
    // Incomplete migration history can make the original CREATE disagree with the effective schema.
    if (session.type === 'erd' && ranked.length !== candidates.length) return null;
    let migrations;
    if (migrationCandidates.length) {
      migrations = readSources(session, migrationCandidates, question).ranked;
      if (migrations.length !== migrationCandidates.length) return null;
    }
    if (session.type === 'timeline') extraction = releases(ranked, session, add);
    if (session.type === 'waterfall') {
      const gaps = [];
      extraction = timings(ranked, add, gaps);
      if (gaps.length) session.coverageGaps = gaps;
    }
    if (session.type === 'class') extraction = await classes(ranked, add, link);
    if (session.type === 'erd') extraction = await declarations(session.type, ranked, add, link, items, undefined, migrations);
  }
  if (!extraction || !items.length) return null;
  session.evidence = pending;
  return { extraction, items, links };
}

function fileTree(files, session, add) {
  const root = session.scope || '.';
  const ids = new Map();
  function directory(dir) {
    if (ids.has(dir)) return ids.get(dir);
    // path-contract-allow: git-path -- Stop at the scope key in the Git tree.
    const parent = dir === root ? null : directory(path.posix.dirname(dir));
    const label = dir === '.' ? path.basename(session.root) : path.posix.basename(dir);
    const id = add({ label, ...(parent ? { parent } : {}) }, { path: dir, kind: 'directory' });
    ids.set(dir, id);
    return id;
  }
  for (const file of files) {
    const parent = directory(path.posix.dirname(file.path));
    add({ label: path.posix.basename(file.path), parent }, { path: file.path, oid: file.oid });
  }
  return { source: 'Git files and directories', files: files.length };
}

function releaseRange(ranked, session, add) {
  const rows = [];
  const extraction = releases(ranked, session, (item, source) => rows.push({ item, source }));
  rows.sort((a, b) => Date.parse(a.item.at) - Date.parse(b.item.at));
  const range = /\bv?(\d+\.\d+(?:\.\d+)?)\s*(?:\.\.|-|–|—|to|through|至|到)\s*v?(\d+\.\d+(?:\.\d+)?)/i.exec(session.question);
  let selected = rows;
  if (range) {
    const versions = rows.map(row => row.item.title.replace(/^v/, ''));
    const bounds = range.slice(1).map(v => versions.indexOf(v));
    if (bounds.includes(-1)) throw new Error('Missing release range endpoint in tags and CHANGELOG.');
    // A tag can be backfilled or share a creator date with another tag.
    const compare = (a, b) => a.localeCompare(b, 'en', { numeric: true });
    const [first, last] = range.slice(1).sort(compare);
    selected = rows.filter((_, i) => compare(versions[i], first) >= 0 && compare(versions[i], last) <= 0);
  }
  for (const { item, source } of selected) add(item, source);
  return extraction;
}

async function draftInventory(session, files, add, link, items) {
  const { type, question } = session;
  const eligible = files.filter(f => discoverable(session, f)
    && (!/(?:^|\/)(?:testdata\/|tests?\.)/.test(f.path) || requestedPath(session, f)));
  if (type === 'tree') return fileTree(eligible, session, add);
  const pattern = { class: /\.(?:[cm]?[jt]sx?|go|py)$/i, erd: /\.(?:sql|prisma|py)$/i }[type] || filters[type];
  let candidates = eligible.filter(file => pattern.test(file.path));
  const explicit = candidates.filter(f => requestedPath(session, f));
  let migrationCandidates = [];
  if (explicit.length) {
    if (type === 'erd' && explicit.some(f => /\.sql$/i.test(f.path))) {
      migrationCandidates = candidates.filter(f => /\.sql$/i.test(f.path) && !explicit.includes(f));
    }
    candidates = explicit;
  } else if (type === 'class') {
    const directories = question.match(/[\w.-]+(?:\/[\w.-]+)+/g) ?? [];
    const scoped = candidates.filter(f => directories.some(dir => inSubtree(f, dir)));
    if (scoped.length) candidates = scoped;
  }
  const { ranked } = readSources(session, candidates, question, explicit.length === 1 ? explicit[0].path : undefined);
  if (ranked.length !== candidates.length && ['timeline', 'waterfall'].includes(type)) return null;
  const migrations = migrationCandidates.length ? readSources(session, migrationCandidates, question).ranked : undefined;
  if (type === 'timeline') return releaseRange(ranked, session, add);
  if (type === 'waterfall') return traceInventory(ranked, add, session.coverageGaps);
  return declarations(type, ranked, add, link, items, session.coverageGaps, migrations);
}

async function declarations(type, ranked, add, link, items, gaps, migrations) {
  const groups = new Map();
  for (const source of ranked) {
    const lang = filters.erd.test(source.path) ? 'tables' : /\.(py|go)$/i.exec(source.path)?.[1].toLowerCase() ?? 'ts';
    if (!groups.has(lang)) groups.set(lang, []);
    groups.get(lang).push(source);
  }
  const descriptions = [];
  for (const [lang, sources] of groups) {
    const before = items.length;
    let result;
    if (lang === 'ts') result = await classes(sources, add, link, gaps);
    else if (lang === 'tables') {
      const { tables } = await import('./tables.mjs');
      result = tables(sources, add, link, gaps, before, migrations);
      if (!result) return null;
    } else {
      const { pythonTypes, goTypes, pythonModels } = await import('./models.mjs');
      result = type === 'erd' ? pythonModels(sources, add, link, gaps, before)
        : lang === 'go' ? goTypes(sources, add, gaps) : pythonTypes(sources, add, link, gaps);
    }
    if (items.length > before) descriptions.push(result.source);
  }
  return descriptions.length ? { source: descriptions.join(' + ') } : null;
}
