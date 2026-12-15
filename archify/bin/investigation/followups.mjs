import { tokens } from './repository-index.mjs';

// Search the same pinned files for alternative branches and indirect
// writes. These are leads for a human, never candidate facts.
export function followups(session, index, results, citations, blobs, seen) {
  const { docs, paths } = index;
  const { allowed, scores, anchors } = results;
  const candidates = [];
  const selectedFiles = new Set([...citations.keys()].map(id => docs[id].file));
  const linesOf = file => {
    const blob = blobs.get(paths[file].oid);
    return blob.lines ??= blob.content.replace(/(?:\r\n|\r|\n)$/, '').split(/\r\n?|\n/);
  };
  function add(file, first, last, weight, reason) {
    const lines = linesOf(file);
    const a = Math.max(1, first), b = Math.min(lines.length, last);
    let count = 0;
    for (let i = a; i <= b; i++) if (!seen.get(file)?.has(i)) count++;
    if (count) candidates.push({ fileId: file, a, b, weight, reason });
  }
  const eligible = file => allowed[file] && blobs.has(paths[file].oid)
    && !/mock|testdata|generated|standby|fixture|metrics|_gen\.|\.md$/i.test(paths[file].path);
  if (session.type === 'lifecycle') {
    // Enum families survive naming differences between identifier spellings,
    // e.g. OrderStateClosed and ORDER_STATE_CLOSED.
    const families = new Set();
    const writers = [...new Set([...citations.keys()].map(id => docs[id].name)
      .filter(name => /^(?:set|update|change).*?(?:state|status)$/i.test(name)))];
    for (const e of citations.values()) {
      for (const match of e.text.matchAll(/\b([A-Z][A-Z0-9_]*_STATE)_\w+/g)) families.add(match[1]);
    }
    for (const [file] of paths.entries()) {
      if (!eligible(file)) continue;
      const lines = linesOf(file);
      for (const [i, row] of lines.entries()) {
        const family = /\b([A-Z][A-Z0-9_]*_STATE)_\w+/.exec(row)?.[1];
        const update = writers.some(name => row.includes(name + '('));
        if (!(update || families.has(family))) continue;
        const nearby = update && lines.slice(Math.max(0, i - 8), i + 9).some(s => families.has(/\b([A-Z][A-Z0-9_]*_STATE)_\w+/.exec(s)?.[1]));
        const weight = (update ? 3 : 0) + (nearby ? 6 : 0) + (selectedFiles.has(file) ? 2 : 0) + (family ? 4 : 0);
        add(file, i - 10, i + 18, weight, 'state guard or write');
      }
    }
  }
  if (session.type === 'dataflow') {
    // A method on a collaborator may have no statically resolved receiver.
    // Follow same-file definitions and context manager acquisition separately.
    const calls = new Map();
    const attributes = new Set();
    for (const [id, e] of citations) {
      const file = docs[id].file;
      if (!calls.has(file)) calls.set(file, new Set());
      const names = calls.get(file);
      for (const [, name] of e.text.matchAll(/\.(\w+)\s*\(/g)) names.add(name);
      for (const [, name] of e.text.matchAll(/\.(\w+)/g)) attributes.add(name);
      if (/\bwith\s+/.test(e.text)) names.add('__enter__');
    }
    for (const [id, d] of docs.entries()) {
      if (!d.name || !eligible(d.file) || citations.has(id)) continue;
      const local = calls.get(d.file)?.has(d.name);
      const writer = /write|store|save|serializ|override|add_or_update|__enter__|build.*(?:doc|record)|transform|signal/i.test(d.name);
      const property = attributes.has(d.name) && d.qualified && d.line > 1 && /@property/.test(linesOf(d.file)[d.line - 2]);
      const classifier = /^(?:match|classify|predict)_/.test(d.name) && results.terms.has('classifier');
      if (!local && !writer && !property && !classifier) continue;
      if (property || classifier) {
        add(d.file, d.line, d.end, 14 + Math.log2(1 + scores[id]), 'field or classification rule');
        continue;
      }
      const weight = (local ? 4 : 0) + (writer ? 6 : 0) + (selectedFiles.has(d.file) ? 2 : 0) + Math.log2(1 + scores[id]);
      add(d.file, d.line, d.end, weight, local ? 'possible callee' : 'related writer');
    }
  }
  if (session.type === 'workflow' || session.type === 'sequence') {
    const rare = [...anchors].filter(t => !t.includes('_') && index.postings[t].split(',').length < docs.length / 50);
    for (const [id, d] of docs.entries()) {
      if (!d.name || !eligible(d.file) || !scores[id] || citations.has(id)) continue;
      const lines = linesOf(d.file);
      const weight = Math.log2(1 + scores[id]) + (selectedFiles.has(d.file) ? 2 : 0);
      for (let n = d.line; n <= d.end; n++) {
        const row = lines[n - 1];
        if (!row || row.length > 500 || /^\s*(?:\/\/|#)/.test(row)) continue;
        const words = tokens(row);
        if (!rare.some(t => words.includes(t))) continue;
        const branch = /\b(?:if|switch|case|return|except|raise|throw)\b/.test(row);
        add(d.file, n - 9, n + 14, weight + (branch ? 2 : 0), 'alternate branch');
      }
    }
  }
  // Merge nearby hits and use density as a tie-breaker within each window.
  candidates.sort((a, b) => a.fileId - b.fileId || a.a - b.a);
  const windows = [];
  for (const hit of candidates) {
    const prev = windows.at(-1);
    if (prev && prev.fileId === hit.fileId && hit.a <= prev.b + 3 && hit.b - prev.a < 100) {
      prev.b = Math.max(prev.b, hit.b);
      prev.weight = Math.max(prev.weight, hit.weight) + 0.1;
    } else windows.push(hit);
  }
  // Spread follow-ups across files before revisiting the same module.
  const count = new Map();
  for (const hit of windows.sort((a, b) => b.weight - a.weight)) {
    const n = count.get(hit.fileId) ?? 0;
    if (session.type === 'workflow') hit.weight -= n * 1.5;
    count.set(hit.fileId, n + 1);
  }
  return windows.sort((a, b) => b.weight - a.weight).slice(0, 32).map(({ fileId, a, b, reason }) =>
    ({ reason, expand: paths[fileId].path + ':' + a + '-' + b }));
}

// Keep a run of neighboring methods together in one request. Expansion
// subtracts already displayed lines, including nested declarations.
export function nearby({ docs, paths }, ranked, seen, citations) {
  const ranges = [];
  for (const id of ranked) {
    const { file: fileId, line, end } = docs[id];
    let start = citations.get(id)?.line ?? line;
    while (start <= end && seen.get(fileId)?.has(start)) start++;
    if (start > end) continue;
    const match = ranges.find(row => row.fileId === fileId && start <= row.end + 8 && end >= row.start - 8
      && Math.max(end, row.end) - Math.min(start, row.start) < 180);
    if (match) {
      match.start = Math.min(match.start, start);
      match.end = Math.max(match.end, end);
    } else if (ranges.length < 25) ranges.push({ fileId, start, end });
    if (ranges.length === 25) break;
  }
  return ranges.map(({ fileId, start, end }) => ({ reason: 'related implementation', expand: paths[fileId].path + ':' + start + '-' + end }));
}
