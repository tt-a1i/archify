// Only visible, verbatim HEAD lines can be anchors. An elided line cannot
// claim even a proximity hit until an expansion actually supplies it.
export function scoreDraft(refs, outputs, readSource) {
  const files = new Map();
  for (const ref of refs) {
    const [, file, first, last = first] = /^(.+):(\d+)(?:-(\d+))?$/.exec(ref);
    if (!files.has(file)) files.set(file, { lines: readSource(file).split(/\r\n?|\n/), wanted: new Set(), seen: new Set(), omitted: new Set() });
    const { wanted, lines } = files.get(file);
    if (+first < 1 || +last < +first || +last > lines.length) throw new Error('Invalid oracle range ' + ref);
    for (let i = +first; i <= +last; i++) wanted.add(i);
  }
  for (const output of outputs) {
    for (const { path, line, end_line, text } of output.evidence) {
      const file = files.get(path);
      if (!file || !text) continue;
      const numbered = text.startsWith(line + ': ') && text !== file.lines.slice(line - 1, end_line).join('\n');
      for (const [index, row] of text.split(/\r\n?|\n/).entries()) {
        const marker = numbered && /^… omitted (\d+)-(\d+)$/.exec(row);
        if (marker) {
          for (const i of file.wanted) {
            if (i >= line && i <= end_line && i >= +marker[1] && i <= +marker[2]) file.omitted.add(i);
          }
          continue;
        }
        const match = numbered && /^(\d+): (.*)$/.exec(row);
        if (numbered && !match) continue;
        const i = match ? +match[1] : line + index;
        if (i >= line && i <= end_line && (match ? match[2] : row) === file.lines[i - 1]) file.seen.add(i);
      }
    }
  }
  let hits = 0, near = 0, omitted = 0, total = 0;
  for (const file of files.values()) {
    for (const i of file.wanted) {
      total++;
      if (file.seen.has(i)) hits++;
      else if (file.omitted.has(i)) omitted++;
      else for (let n = i - 10; n <= i + 10; n++) {
        if (file.seen.has(n)) { near++; break; }
      }
    }
  }
  const percent = count => +(100 * count / total).toFixed(1);
  return { total, hits, exact: percent(hits), within10: percent(hits + near), omitted: percent(omitted) };
}

// Score the actual rendered blocks. Headings, lead references and session
// ranges cannot earn credit without visible, verbatim source lines.
export function markdownEvidence(markdown) {
  const entries = [];
  for (const [, id, path, first, last, text] of markdown.matchAll(/^### (E\d+) (.+):(\d+)-(\d+)\n```text\n([\s\S]*?)\n```$/gm)) {
    entries.push({ id, path, line: +first, end_line: +last, text });
  }
  return entries;
}

// Weight briefs equally. A thousand-line oracle must not dwarf a smaller
// service. Show partial coverage explicitly (sentence is architecture-only).
export function summarizeRecall(rows) {
  const groups = Map.groupBy(rows, row => row.type);
  groups.set('all', rows);
  return Array.from(groups, ([type, cases]) => {
    const result = { type, cases: cases.length };
    for (const field of ['noTerms', 'sentence', 'terms', 'expanded', 'noTermsExpanded']) {
      const scores = cases.map(row => row[field]).filter(Boolean);
      if (!scores.length) continue;
      const sum = scores.reduce((total, score) => total + score.hits / score.total, 0);
      result[field] = { cases: scores.length, exact: +(100 * sum / scores.length).toFixed(1) };
    }
    return result;
  });
}
