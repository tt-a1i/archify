import assert from 'node:assert/strict';
import test from 'node:test';
import { book, evidenceView } from '../archify/bin/investigation/evidence-book.mjs';
import { compactGraph } from '../archify/bin/investigation/compact.mjs';

// Check the lines an author actually receives, independently of the index's
// reported matches. A folded range must not count as visible evidence.
test('overlapping evidence blocks expose exact source lines once per block and reject unseen citations', () => {
  const lines = ['function submit() {', '  // internal', '  // extra', '  save();', '}'];
  const session = {
    type: 'architecture', question: 'submit', coverage: [{ id: 'Q1', text: 'submit', candidates: ['E1', 'E2'] }],
    repository: { url: 'https://github.com/example/shop', revision: 'a'.repeat(40) },
    coverageGaps: [],
    evidence: [
      { id: 'E1', path: 'src/order api.ts', line: 1, end_line: 5, text: lines.join('\n'), hits: [4] },
      { id: 'E2', path: 'src/order api.ts', line: 3, end_line: 4, text: lines.slice(2, 4).join('\n') },
    ],
  };
  const { markdown } = book(session, evidenceView(session));
  const seen = new Set();
  for (const [, number, text] of markdown.matchAll(/^(\d+): (.*)$/gm)) {
    assert.equal(text, lines[number - 1]);
    seen.add(Number(number));
  }
  assert.deepEqual(seen, new Set([1, 3, 4, 5]));
  const graph = sources => compactGraph(session, {
    meta: { title: 'Submission' }, components: [{ id: 'api', type: 'backend', label: 'Order API', sources }],
  });
  assert.throws(() => graph('E1:2'), /citations/);
  assert.throws(() => graph('E1:3'), /citations/);
  assert.deepEqual(graph('E2:3').components[0].sources, [{ path: 'src/order api.ts', line: 3, end_line: 3 }]);
});
