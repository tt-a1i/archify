// Keep exact source text in the session. Display-only markers and numbers
// must never participate in symbol verification.
export function preview({ hits, text, line, ...entry }) {
  if (!hits) return { ...entry, line, text };
  const keep = new Set(hits);
  let signature = true, omitted;
  const result = [];
  for (const [i, value] of text.split('\n').entries()) {
    const n = line + i;
    const control = /\b\w+\s*\(|\b(?:await|defer|go|yield|break|continue|finally|select)\b|(?:\.|=>|:=)\s*$/.test(value)
        || /\b(?:if|else|switch|case|default|guard|except|catch|throw|raise|return|panic|err\w*)\b/i.test(value);
    if (signature || keep.has(n) || n === entry.end_line || control || /(?:\.|\])\w*\s*(?::=|=(?!=))/.test(value)) {
      if (omitted) result.push('… omitted ' + omitted + '-' + (n - 1));
      omitted = undefined;
      result.push(n + ': ' + value);
    } else omitted ??= n;
    if (/[{:]$/.test(value.trimEnd())) signature = false;
  }
  return { ...entry, line, text: result.join('\n') };
}

export function displayed(entry) {
  if (!entry.text) return [];
  const numbered = entry.text.startsWith(entry.line + ': ');
  return entry.text.split('\n').flatMap((row, i) => {
    if (!numbered) return [entry.line + i];
    const match = /^(\d+): /.exec(row);
    return match ? [+match[1]] : [];
  });
}

// For long Python inventories keep declarative fields, constraints, signatures,
// and the bodies of methods explicitly requested by the author.
export function members(entry, terms) {
  if (!entry.path.endsWith('.py') || !entry.text || entry.end_line - entry.line < 60) return entry;
  if (/^class \w*(?:Protocol|Registry)\b/m.test(entry.text)) return entry;
  const result = [];
  let skip = false, omitted;
  for (const [i, value] of entry.text.split('\n').entries()) {
    const n = entry.line + i;
    const method = /^    (?:async )?def (\w+)/.exec(value);
    if (method) skip = !terms.has(method[1].toLowerCase());
    else if (/^    (?:class |@|\w+\s*[:=])/.test(value)) skip = false;
    if (i && (skip && !method || !value.trim() || /^\s*#/.test(value))) {
      omitted ??= n;
      continue;
    }
    if (omitted) result.push('… omitted ' + omitted + '-' + (n - 1));
    omitted = undefined;
    result.push(n + ': ' + value);
  }
  if (omitted) result.push('… omitted ' + omitted + '-' + entry.end_line);
  return { ...entry, text: result.join('\n') };
}

// Ask for a named method before spending the delta on an entire folded
// class. Decorators and multi-line signatures belong to the same block.
export function requestedMethods(entry, terms) {
  if (!entry.text || !entry.path.endsWith('.py')) return [];
  const lines = entry.text.split('\n'), ranges = [];
  for (const [i, value] of lines.entries()) {
    const method = /^    (?:async )?def (\w+)/.exec(value);
    if (!method || !terms.has(method[1].toLowerCase())) continue;
    let start = i, end = i;
    while (start && /^    @/.test(lines[start - 1])) start--;
    while (end + 1 < lines.length && !/^    (?:class |@|(?:async )?def |\w+\s*[:=])/.test(lines[end + 1])) end++;
    ranges.push({ reason: method[1] + ' body', expand: entry.path + ':' + (entry.line + start) + '-' + (entry.line + end) });
  }
  return ranges;
}
