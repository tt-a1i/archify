// Keep exact source text in the session. Display-only markers and numbers
// must never participate in symbol verification.
export function preview({ hits, text, line, ...entry }) {
  if (!hits) return { ...entry, line, text };
  const keep = new Set(hits);
  let signature = true, omitted;
  const result = [];
  for (const [i, value] of text.split('\n').entries()) {
    const n = line + i;
    if (signature || keep.has(n) || /\b\w+\s*\(|\b(?:await|defer|go|yield|break|continue|finally|select)\b|(?:\.|=>|:=)\s*$/.test(value)
        || /\b(?:if|else|switch|case|default|guard|except|catch|throw|raise|return|panic|err\w*)\b/i.test(value) || n === entry.end_line) {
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
