import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rangeText } from '../core/source-range.mjs';

// The previous implementation kept the entire line, including its ending,
// and trimmed only the two lines used to check the columns.
const referencePolicies = {
  ts: [/[^\r\n\u2028\u2029]*(?:\r\n|[\r\n\u2028\u2029]|$)/g, /(?:\r\n|[\r\n\u2028\u2029])$/],
  lf: [/[^\n]*(?:\n|$)/g, /\n$/],
  crlf: [/[^\r\n]*(?:\r\n|\r|\n|$)/g, /(?:\r\n|\r|\n)$/],
};

function referenceRange(text, { line, column, endLine, endColumn }, [matcher, ending]) {
  const lines = text.match(matcher);
  const start = lines[line - 1];
  const end = lines[endLine - 1];
  if (start === undefined || end === undefined || endLine < line
    || (endLine === line && endColumn <= column)
    || column > start.replace(ending, '').length + 1
    || endColumn > end.replace(ending, '').length + 1) return null;
  const offset = number => lines.slice(0, number - 1).join('').length;
  return text.slice(offset(line) + column - 1, offset(endLine) + endColumn - 1);
}

test('source ranges preserve the previous line policies and exact UTF-16 slices', () => {
  const policies = [['ts', 'ts'], ['go', 'lf'], ['rust', 'lf'], ['py', 'crlf']];
  const inputs = ['', 'abc', 'abc\n', 'a\r\nb\rc\u2028d\u2029e', '\r\n\n\r', 'a😀b\r\n😀\n'];
  for (const text of inputs) {
    // Return to the first policy on the same string to exercise cache switching.
    for (const [language, policy] of [...policies, policies[0]]) {
      for (let line = 1; line <= 7; line++) {
        for (let endLine = 1; endLine <= 7; endLine++) {
          for (let column = 1; column <= 5; column++) {
            for (let endColumn = 1; endColumn <= 5; endColumn++) {
              const range = { line, column, endLine, endColumn };
              const expected = referenceRange(text, range, referencePolicies[policy]);
              const actual = rangeText(text, range, language);
              if (actual !== expected) assert.equal(actual, expected, JSON.stringify({ text, language, range }));
            }
          }
        }
      }
    }
  }
});

test('source ranges accept a terminal EOF line and reject invalid coordinates', () => {
  const eof = { line: 1, column: 1, endLine: 2, endColumn: 1 };
  assert.equal(rangeText('', eof, 'ts'), null);
  assert.equal(rangeText('abc', eof, 'ts'), 'abc');
  assert.equal(rangeText('abc\n', eof, 'ts'), 'abc\n');
  assert.equal(rangeText('abc', { ...eof, column: 4 }, 'ts'), '');
  assert.equal(rangeText('a😀b', { line: 1, column: 2, endLine: 1, endColumn: 3 }, 'ts'), '\uD83D');
  for (const invalid of [{ line: 0 }, { column: -1 }, { endLine: 1.5 }, { endColumn: '1' }]) {
    assert.equal(rangeText('abc', { ...eof, ...invalid }, 'ts'), null);
  }
});
