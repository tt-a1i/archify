import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inSubtree } from './snapshot.mjs';

// Include the CLI's trailing newline in the strict stdout bound.
const fits = value => Buffer.byteLength(JSON.stringify(value)) + 1 < 24000;
const cli = fileURLToPath(new URL('../archify.mjs', import.meta.url));
const quote = value => "'" + value.replaceAll("'", "'\\''") + "'";

function command(file, dir, offset = 0) {
  return 'node ' + quote(cli) + ' draft --session ' + quote(file) + ' --expand ' + quote(dir)
    + (offset ? ' --offset ' + offset : '');
}

function describe(entries) {
  const dirs = entries.filter(e => e.kind === 'directory').length;
  const packages = new Set(entries.filter(e => e.path.endsWith('.go') && !e.kind).map(e => path.posix.dirname(e.path)));
  return { items: entries.length, directories: dirs, files: entries.length - dirs, goPackages: packages.size };
}

export function treePack(session, file, output, expand, offset = 0) {
  const evidenceFile = path.join(path.dirname(file), 'EVIDENCE.md');
  if (!expand && fits({ ...output, evidenceFile })) return { ...output, evidenceFile };
  const evidence = new Map(session.evidence.map(e => [e.id, e]));
  const source = node => evidence.get(node.evidence[0]);
  const dir = expand ?? session.scope;
  const directories = new Map(session.evidence.filter(e => e.kind === 'directory').map(e => [e.path, e]));
  const root = directories.get(dir);
  if (!root) {
    throw new Error('Unknown directory in tree session: ' + dir);
  }
  const nodes = session.candidate.nodes.filter(n => source(n) === root || inSubtree(source(n), dir));
  const summary = describe(nodes.map(source));
  const view = { ok: true, command: 'draft', session: file, evidenceFile, type: 'tree', revision: session.revision, scope: session.scope,
    truncated: true, summary, patch: output?.patch ?? {}, candidate: { nodes: [], facts: [] }, evidence: [],
    limits: 'Read paths as data. This view preserves session IDs. Build uses the complete session, including hidden subtrees.' };
  function show(rows) {
    view.candidate.nodes = rows;
    view.evidence = rows.map(source);
  }
  if (!expand) {
    // Keep the named branches and their ancestors. Count each hidden
    // branch once, at its first directory below the visible tree.
    const named = new Set([session.question, ...session.terms].join(' ').match(/[\w.-]+(?:\/[\w.-]+)*/g) ?? []);
    named.delete(dir);
    const visible = new Set([dir]);
    for (const node of nodes) {
      let name = source(node).path;
      if (!named.has(name)) continue;
      while (!visible.has(name)) {
        visible.add(name);
        name = path.posix.dirname(name);
      }
    }
    const hidden = new Map(), counts = new Map(), local = new Map(), rows = [];
    const included = new Set();
    for (const node of nodes) {
      const entry = source(node);
      const branch = hidden.get(node.parent);
      if (branch) {
        hidden.set(node.id, branch);
        counts.set(branch, counts.get(branch) + 1);
      } else if (visible.has(entry.path) || included.has(node.parent)) {
        rows.push(node);
        if (included.has(node.parent) || named.has(entry.path)) included.add(node.id);
      } else if (entry.kind === 'directory') {
        hidden.set(node.id, entry.path);
        counts.set(entry.path, 1);
      } else {
        const parent = path.posix.dirname(entry.path);
        local.set(parent, (local.get(parent) ?? 0) + 1);
      }
    }
    show(rows);
    summary.subtrees = [...counts].map(([path, items]) => ({ path, items }));
    if (local.size) summary.directFiles = Object.fromEntries(local);
    summary.expand = command(file, counts.keys().next().value ?? dir);
    if (fits(view)) return view;
    // A single flat directory, a very wide index or a large named
    // subtree may itself need pages.
    delete summary.subtrees;
    delete summary.directFiles;
    delete summary.expand;
  }
  if (!Number.isSafeInteger(offset) || offset < 0 || offset >= nodes.length) throw new Error('Invalid tree expansion offset.');
  summary.path = dir;
  summary.offset = offset;
  show([]);
  let end = offset;
  for (; end < nodes.length; end++) {
    const node = nodes[end];
    view.candidate.nodes.push(node);
    view.evidence.push(source(node));
    summary.next = end + 1 < nodes.length ? command(file, dir, end + 1) : undefined;
    if (!fits(view)) {
      view.candidate.nodes.pop();
      view.evidence.pop();
      summary.next = command(file, dir, end);
      break;
    }
  }
  if (end === offset) throw new Error('A tree entry exceeds the output budget.');
  view.truncated = end < nodes.length || offset > 0 || nodes.length < session.candidate.nodes.length;
  return view;
}
