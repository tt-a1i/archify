import assert from 'node:assert/strict';
import test from 'node:test';
import { markdownEvidence, scoreDraft, summarizeRecall } from '../scripts/draft-recall.mjs';

test('recall deduplicates overlapping refs, separates omissions and ignores folded or inaccurate lines', () => {
  const read = () => Array.from({ length: 40 }, (_, i) => 'row ' + (i + 1)).join('\n');
  const refs = ['a:1-3', 'a:3', 'a:13', 'a:14', 'a:35'];
  const draft = { evidence: [
    { path: 'a', line: 1, end_line: 3, text: '1: row 1\n… omitted 2-2\n3: row 3' },
    { path: 'a', line: 35, end_line: 35, text: ' row 35' },
    { path: 'a', line: 14, end_line: 14 },
    { path: 'b', line: 35, end_line: 35, text: 'row 35' },
  ] };
  assert.deepEqual(scoreDraft(refs, [draft], read), { total: 6, hits: 2, exact: 33.3, within10: 50, omitted: 16.7 });
  const extra = { evidence: [{ path: 'a', line: 2, end_line: 2, text: 'row 2' }] };
  assert.deepEqual(scoreDraft(refs, [draft, extra], read), { total: 6, hits: 3, exact: 50, within10: 66.7, omitted: 0 });
});

test('Markdown recall ignores prose and folded ranges and separates missing lines from visible code', () => {
  const md = ['### E1 dir/a b.ts:1-3', '```text', '1: abc', '… omitted 2-2', '3: wrong', '```',
    '### E2 dir/a b.ts:4-4 · folded', '4: xyz'].join('\n');
  const evidence = markdownEvidence(md);
  assert.deepEqual(scoreDraft(['dir/a b.ts:1-4'], [{ evidence }], () => 'abc\n123\ndef\nxyz'),
    { total: 4, hits: 1, exact: 25, within10: 75, omitted: 25 });
});

test('summary gives briefs equal weight and names the sentence denominator', () => {
  const zero = { hits: 0, total: 10 };
  const full = { hits: 1000, total: 1000 };
  const rows = summarizeRecall([
    { type: 'architecture', noTerms: zero, sentence: full },
    { type: 'workflow', noTerms: full },
  ]);
  assert.deepEqual(rows.at(-1), { type: 'all', cases: 2,
    noTerms: { cases: 2, exact: 50 }, sentence: { cases: 1, exact: 100 } });
});
