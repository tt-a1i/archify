import { textUnits } from './utils.mjs';

const separator = /[\s、/:：·+,，;；]/u;
const orphanUnits = 2;
let graphemes;

// Keep the measured line count. Only move a break inside a pair of lines,
// using the source to recover whitespace trimmed by the initial wrap.
export function balanceLines(text, lines, limit) {
  if (lines.length < 2) return lines;
  const result = [...lines];
  let remaining = text.slice(text.indexOf(lines[0]));
  for (let i = 0; i < result.length - 1; i++) {
    const left = result[i];
    const right = result[i + 1];
    const tail = remaining.slice(left.length);
    const gap = tail.length - tail.trimStart().length;
    const orphan = i === result.length - 2 && textUnits(right) <= orphanUnits;
    const natural = gap || separator.test(left.at(-1)) || left.endsWith('.');
    if (orphan || (!natural && (separator.test(left) || separator.test(right)))) {
      const pair = remaining.slice(0, left.length + gap + right.length);
      const split = findBreak(pair, left.length, limit, orphan, natural);
      if (split) {
        result[i] = pair.slice(0, split).trimEnd();
        result[i + 1] = pair.slice(split).trimStart();
      }
    }
    remaining = remaining.slice(result[i].length).trimStart();
  }
  return result;
}

function findBreak(pair, original, limit, orphan, natural) {
  graphemes ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  let preferred;
  let fallback;
  for (const { segment, index } of graphemes.segment(pair)) {
    const boundary = separator.test(segment);
    // Only shift graphemes to repair an orphan in an already split token.
    if (!boundary && (!orphan || natural)) continue;
    const end = index + segment.length;
    const before = pair.slice(0, end).trimEnd();
    const after = pair.slice(end).trimStart();
    if (!before || !after || separator.test(after[0])) continue;
    if (textUnits(before) > limit || textUnits(after) > limit) continue;
    if (orphan && (textUnits(before) <= orphanUnits || textUnits(after) <= orphanUnits)) continue;
    // Prefer carrying the split token down. If it won't fit, try finishing it above.
    if (!boundary) fallback = end;
    else if (end <= original) preferred = end;
    else return preferred ?? end;
  }
  return preferred ?? fallback;
}
