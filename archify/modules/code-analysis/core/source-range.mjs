// Exact captured spans: UTF-16 columns and the producer's source line policy.
import { createHash } from 'node:crypto';

const LF_BREAK = /\n/g;
const CRLF_BREAK = /\r\n?|\n/g;
const TS_BREAK = /\r\n?|[\n\u2028\u2029]/g;
let cachedText, cachedIndex, cachedPolicy;

function lineIndex(text, policy) {
  if (text !== cachedText || policy !== cachedPolicy) {
    const lengths = [], offsets = [0];
    let offset = 0;
    for (const ending of text.matchAll(policy)) {
      lengths.push(ending.index - offset);
      offset = ending.index + ending[0].length;
      offsets.push(offset);
    }
    lengths.push(text.length - offset);
    // The original line matcher also matched an empty string at EOF.
    // A trailing break already contributes that line.
    if (offset < text.length) {
      offsets.push(text.length);
      lengths.push(0);
    }
    cachedText = text;
    cachedPolicy = policy;
    cachedIndex = { lengths, offsets };
  }
  return cachedIndex;
}

export function rangeText(text, range, language) {
  if (typeof text !== 'string' || !range) return null;
  const { line, column, endLine, endColumn } = range;
  if (![line, column, endLine, endColumn].every(v => Number.isInteger(v) && v > 0)
    || endLine < line || (endLine === line && endColumn <= column)) return null;
  const policy = language === 'ts' ? TS_BREAK : language === 'go' || language === 'rust' ? LF_BREAK : CRLF_BREAK;
  const { lengths, offsets } = lineIndex(text, policy);
  if (endLine > lengths.length || column > lengths[line - 1] + 1 || endColumn > lengths[endLine - 1] + 1) return null;
  return text.slice(offsets[line - 1] + column - 1, offsets[endLine - 1] + endColumn - 1);
}

export function validSourceRange(text, fn, language) {
  const range = fn?.sourceRange;
  if (!range || range.line !== fn.line || range.endLine !== fn.endLine) return false;
  const slice = rangeText(text, range, language);
  return slice !== null && createHash('sha256').update(slice).digest('hex') === range.sha256;
}
