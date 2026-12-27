import assert from 'node:assert/strict';
import test from 'node:test';
import { compactGraph } from '../archify/bin/investigation/compact.mjs';
import { sequenceMessages } from '../archify/bin/investigation/graph-defaults.mjs';
import { renderSequence } from '../archify/renderers/sequence/render-sequence.mjs';

const participants = Object.entries({
  client: 'external', api: 'backend', policy: 'security', cache: 'database', db: 'database', logger: 'messagebus',
}).map(([id, type]) => ({ id, label: id, type }));
const call = { from: 'api', to: 'policy', label: 'Verify permission' };
const reply = { from: 'policy', to: 'api', label: 'Permission denied', variant: 'return' };

test('inferred Sequence timing keeps ordinary rows compact and clears a wrapped note locally', () => {
  const edges = Array.from({ length: 23 }, (_, i) => i % 2 ? reply : call);
  edges[7] = { ...reply, note: 'Only the owner can retry a rejected change.' };
  const messages = sequenceMessages(participants, edges);
  assert.deepEqual(messages.map(({ y, ...edge }) => edge), edges);
  for (const [i, message] of messages.slice(1).entries()) {
    const gap = message.y - messages[i].y;
    if (edges[i].note) assert.ok(gap >= 44, `note gap ${gap}`);
    else assert.ok(gap >= 28 && gap <= 36, `ordinary gap ${gap}`);
  }
  const svg = renderSequence({ meta: { quality_profile: 'showcase' }, participants, messages }, { discoverFixes: false });
  const height = Number(svg.match(/viewBox="0 0 [\d.]+ ([\d.]+)"/)?.[1]);
  assert.ok(height < 1150, `23 messages rendered at ${height}px`);
});

test('Sequence defaults keep explicit times even when the author chose wide spacing', () => {
  const timed = [{ ...call, y: 165 }, { ...reply, y: 235 }, { ...call, y: 320 }];
  assert.deepEqual(sequenceMessages(participants, timed).map(m => m.y), [165, 235, 320]);
});

test('inferred messages stay inside an activation pinned to the earlier schedule', () => {
  const bar = { participant: 'policy', from: 190, to: 245 };
  const messages = sequenceMessages(participants, [call, reply], { activations: [bar] });
  assert.ok(messages.every(({ y }) => y >= bar.from && y <= bar.to));
});

test('a wrapped path clears the next caption and the following rows return to ordinary spacing', () => {
  const pair = participants.slice(1, 3);
  const note = 'URL /many/small/path/parts/or/with_some_very_long_keys_without_spaces';
  const messages = sequenceMessages(pair, [{ ...call, note }, reply, call]);
  renderSequence({ meta: { quality_profile: 'showcase' }, participants: pair, messages }, { discoverFixes: false });
  assert.ok(messages[2].y - messages[1].y <= 36);
});

test('compact timing keeps each exchange in its authored phase and clears the shared border', () => {
  const session = { type: 'sequence', question: 'Authorization', evidence: [],
    repository: { url: 'https://github.com/example/shop', revision: 'a'.repeat(40) } };
  const segments = [{ label: 'Initial', from: 160, to: 240 }, { label: 'Retry', from: 240, to: 320 }];
  const graph = compactGraph(session, {
    meta: { title: 'Authorization' }, segments,
    participants: participants.slice(1, 3).map(node => ({ ...node, sources: 'app.js:1' })),
    messages: [call, reply, call, reply].map(edge => ({ ...edge, label: edge.variant ? 'Denied' : 'Check', citations: 'app.js:2' })),
  });
  assert.deepEqual(graph.segments, segments);
  for (const [i, { y }] of graph.messages.entries()) {
    const phase = segments[i < 2 ? 0 : 1];
    assert.ok(y >= phase.from && y <= phase.to, `message ${i} at ${y} in ${phase.label}`);
  }
  renderSequence(graph, { discoverFixes: false });
});

test('compact timing keeps authored adjacent phase titles clear of inferred captions', () => {
  const session = { type: 'sequence', question: 'Order write', evidence: [],
    repository: { url: 'https://github.com/example/shop', revision: 'b'.repeat(40) } };
  const orderParticipants = ['client', 'gateway', 'service', 'queue', 'store', 'worker']
    .map(id => ({ id, label: id, type: id === 'client' ? 'external' : 'backend', sources: 'app.js:1' }));
  const segments = [
    { label: 'Verify the order', from: 197, to: 233 },
    { label: 'Write to storage', from: 233, to: 281 },
  ];
  const graph = compactGraph(session, {
    meta: { title: 'Order write' },
    segments,
    participants: orderParticipants,
    messages: [
      { from: 'gateway', to: 'service', label: 'Validate customer ID', citations: 'app.js:2' },
      { from: 'client', to: 'gateway', label: 'Receive order', citations: 'app.js:3' },
      { from: 'gateway', to: 'service', label: 'Receive order', citations: 'app.js:4' },
    ],
  });
  assert.deepEqual(graph.segments, segments);
  const svg = renderSequence(graph, { discoverFixes: false });
  assert.match(svg, /Verify the order/);
  assert.match(svg, /Write to storage/);
});
