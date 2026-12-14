import path from 'node:path';
import { runGit } from '../../renderers/shared/repository-evidence.mjs';
import { readSources, words } from './snapshot.mjs';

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
      if (seen.size >= 40) break;
    }
  }
  for (const [version, tag] of tags) {
    if (seen.size >= 40) break;
    if (seen.has(version)) continue;
    seen.add(version);
    add({ title: tag.name, at: tag.at, detail: 'Git tag · creator date' }, { path: '.', tag });
  }
  return { source: 'Dated CHANGELOG headings and reachable tags', tagCount: tags.size };
}

function timings(sources, add) {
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
      add({ name, start, ...(end !== undefined ? { end } : { duration }), ...(service ? { service } : {}),
        ...(parent !== undefined ? { parent: ids.get(parent) } : {}) },
      { path: source.path, pointer: '/spans/' + index, text: JSON.stringify({ id: span.id, name, start, end, duration, parent, service }) });
    }
    return { source: source.path, unit: trace.unit, evidence: trace.evidence === 'measured' ? 'measured' : 'illustrative' };
  }
}

async function classes(sources, add, link) {
  const { default: ts } = await import('../../modules/code-analysis/vendor/typescript.cjs');
  const names = new Map();
  const pending = [];
  for (const file of sources.slice(0, 12)) {
    const source = ts.createSourceFile(file.path, file.text, ts.ScriptTarget.Latest, true);
    if (source.parseDiagnostics.length) continue;
    for (const node of source.statements) {
      if (!(ts.isClassDeclaration(node) || ts.isInterfaceDeclaration(node)) || !node.name) continue;
      const start = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
      const end = source.getLineAndCharacterOfPosition(node.end).line + 1;
      const text = node.getText(source);
      if (text.length > 6000 || end - start >= 100 || pending.length >= 24) continue;
      const kind = ts.isInterfaceDeclaration(node) ? 'interface' : node.modifiers?.some(m => m.kind === ts.SyntaxKind.AbstractKeyword) ? 'abstract' : 'class';
      const item = { kind, label: node.name.text, attributes: [], methods: [] };
      for (const member of node.members) {
        const name = member.name?.getText(source) || (ts.isConstructorDeclaration(member) ? 'constructor' : null);
        if (!name) continue;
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
        }
      }
      const id = add(item, { path: file.path, line: start, end_line: end, text });
      // Avoid name-only cross-module bindings.
      names.set(file.path + ':' + item.label, id);
      pending.push({ id, file: file.path, clauses: node.heritageClauses });
    }
  }
  for (const { id, file, clauses } of pending) {
    for (const clause of clauses || []) {
      for (const type of clause.types) {
        const to = names.get(file + ':' + type.expression.getText());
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
  function add(item, source) {
    const id = 'I' + (items.length + 1);
    const evidence = 'E' + (session.evidence.length + 1);
    session.evidence.push({ id: evidence, ...source });
    items.push({ id, ...item, evidence: [evidence] });
    return id;
  }
  let extraction;
  if (session.type === 'tree') extraction = directories(files, session, add);
  else {
    const candidates = files.filter(file => filters[session.type].test(file.path));
    const { ranked } = readSources(session, candidates, session.coverage.map(q => q.text).join(' '));
    // Incomplete migration history can make the original CREATE disagree with the effective schema.
    if (session.type === 'erd' && ranked.length !== candidates.length) return null;
    const link = relation => links.push({ ...relation, evidence: items.find(item => item.id === relation.from).evidence });
    if (session.type === 'timeline') extraction = releases(ranked, session, add);
    if (session.type === 'waterfall') extraction = timings(ranked, add);
    if (session.type === 'class') extraction = await classes(ranked, add, link);
    if (session.type === 'erd') {
      const { tables } = await import('./tables.mjs');
      extraction = tables(ranked, add, link);
    }
  }
  if (!items.length) return null;
  return { extraction, items, links };
}
