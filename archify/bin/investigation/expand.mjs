import { readBatchObjects } from '../../renderers/shared/repository-evidence.mjs';
import { displayed, preview, sourceBudget } from './preview.mjs';
import { pack } from './draft.mjs';
import { repositoryIndex } from './repository-index.mjs';
import { inSubtree, tree, source } from './snapshot.mjs';

async function requests(session, queries) {
  const ranges = [];
  let index;
  for (const query of new Set(queries)) {
    const match = /^(.+):(\d+)(?:-(\d+))?$/.exec(query);
    if (match) {
      ranges.push([match[1], +match[2], +(match[3] ?? match[2])]);
      continue;
    }
    // On a wide tree, an explicit follow-up may target a declaration
    // outside the initial AST sample. Refine once for the entire batch.
    index ??= await repositoryIndex(session.search?.refined < session.search?.scanned
      ? { ...session, entry: queries.filter(value => !/:\d+(?:-\d+)?$/.test(value)) }
      : { ...session });
    const start = ranges.length;
    for (const d of index.docs) {
      if (d.name !== query && d.qualified !== query) continue;
      const file = index.paths[d.file];
      if (!inSubtree(file, session.scope)) continue;
      ranges.push([file.path, d.line, d.end]);
      for (const [caller, line] of d.callers ?? []) {
        const parent = index.paths[index.docs[caller].file];
        if (inSubtree(parent, session.scope)) ranges.push([parent.path, line, line]);
      }
      for (const id of d.implementations ?? []) {
        const impl = index.docs[id], src = index.paths[impl.file];
        if (inSubtree(src, session.scope)) ranges.push([src.path, impl.line, impl.end]);
      }
    }
    if (ranges.length === start) throw new Error('Unknown in-scope symbol ' + query);
  }
  return ranges;
}

// Persist what was displayed, independently of the full verification ranges.
// Repacking an extended session could otherwise hide previously shown rows.
function visible(session, file) {
  if (session.shown) return new Set(session.shown);
  const shown = new Set();
  for (const e of session.extraction ? pack(session, file).evidence : session.evidence.map(preview)) {
    for (const line of displayed(e)) shown.add(e.path + ':' + line);
  }
  return shown;
}

export async function expandEvidence(session, file, queries) {
  const ranges = await requests(session, queries);
  const files = new Map(tree(session).filter(f => inSubtree(f, session.scope)).map(f => [f.path, f]));
  const objects = new Set();
  const extra = session.type === 'architecture' ? (await import('./assembly.mjs')).assemblySource : null;
  for (const [name] of ranges) {
    if (!files.has(name) || (!source.test(name) && !extra?.(name))) throw new Error('Unknown in-scope source ' + name);
    objects.add(files.get(name).oid);
  }
  const blobs = readBatchObjects(session.root, [...objects], true);
  if (!blobs) throw new Error('Cannot read expansion sources.');
  const shown = visible(session, file);
  const evidence = [], remaining = [];
  const admit = extra ? sourceBudget() : null;
  // Reserve space for the envelope and one unserved suffix per request.
  let budget = 47800 - Buffer.byteLength(file) - Buffer.byteLength(JSON.stringify(ranges));
  for (const [path, first, last] of ranges) {
    const blob = blobs.get(files.get(path).oid);
    if (!blob || /[\0\ufffd]/u.test(blob.content)) throw new Error('Unreadable source ' + path);
    const lines = blob.lines ??= blob.content.replace(/(?:\r\n|\r|\n)$/, '').split(/\r\n?|\n/);
    if (first < 1 || first > last || last > lines.length) throw new Error('Invalid expansion range in ' + path);
    let line = first;
    while (line <= last) {
      if (shown.has(path + ':' + line)) { line++; continue; }
      let end = line;
      while (end < last && !shown.has(path + ':' + (end + 1))) end++;
      const text = lines.slice(line - 1, end).join('\n');
      if (text) {
        const row = { id: 'E' + (session.evidence.length + 1), path, line, end_line: end, text };
        const cost = Buffer.byteLength(JSON.stringify(row)) + 1;
        if (cost > budget || admit && !admit(row)) {
          remaining.push(path + ':' + line + '-' + last);
          break;
        }
        budget -= cost;
        session.evidence.push(row);
        evidence.push(row);
        for (let n = line; n <= end; n++) shown.add(path + ':' + n);
      }
      line = end + 1;
    }
  }
  session.shown = [...shown];
  return { evidence, remaining };
}
