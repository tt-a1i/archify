import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compileTree } from '../archify/renderers/tree/render-tree.mjs';
import { compileTimeline } from '../archify/renderers/timeline/render-timeline.mjs';

const oversized = `e${'\u0301'.repeat(36)}`;
const clusters = ['👩‍🔬', '👍🏽', 'e\u0301', '漢\uFE0E', '字\uFE0F', 'ｶﾞ']
  .flatMap(cluster => Array(8).fill(cluster)).concat(oversized, 'Z');
const title = clusters.join('');
const meta = { title: 'Grapheme boundaries' };

function assertGraphemeBoundaries(svg, expectedClusters, expectedText = expectedClusters.join('')) {
  const lines = [...svg.matchAll(/<tspan\b[^>]*>([^<]*)<\/tspan>/gu)].map(([, line]) => line);
  assert.ok(lines.length > 1, 'the title must wrap');
  assert.equal(lines.join(''), expectedText);
  const boundaries = new Set();
  let offset = 0;
  for (const cluster of expectedClusters) {
    offset += cluster.length;
    boundaries.add(offset);
  }
  offset = 0;
  for (const line of lines) {
    offset += line.length;
    assert.ok(boundaries.has(offset), `line splits a grapheme at offset ${offset}: ${line}`);
  }
  return lines;
}

for (const [type, compile] of [
  ['Tree', () => compileTree({ meta, layout: { nodeW: 64, nodeMaxW: 64 }, nodes: [{ id: 'root', label: title }] })],
  ['Timeline', () => compileTimeline({
    meta: { ...meta, evidence: 'illustrative' },
    events: [{ id: 'event', at: '2026-01-01T00:00:00Z', title, kind: 'change' }],
  })],
]) {
  test(`${type} wraps hard tokens at whole grapheme boundaries`, () => {
    const lines = assertGraphemeBoundaries(compile().renderSvg(), clusters, title);
    assert.ok(lines.includes(oversized), 'a grapheme wider than the line must advance intact');
  });
}

test('Tree keeps half-width voiced katakana grapheme clusters intact across CJK breaks', () => {
  const halfWidthClusters = Array(20).fill('ｶﾞ');
  const svg = compileTree({
    meta, layout: { nodeW: 124, nodeMaxW: 124 },
    nodes: [{ id: 'root', label: halfWidthClusters.join('') }],
  }).renderSvg();
  assertGraphemeBoundaries(svg, halfWidthClusters);
});

test('Tree and Timeline segment long unbroken tokens once instead of once per wrapped line', () => {
  const longToken = 'x'.repeat(8192);
  const originalSegment = Intl.Segmenter.prototype.segment;
  let segmentCalls = 0;
  Intl.Segmenter.prototype.segment = function countedSegment(input) {
    if (typeof input === 'string' && input.length > 64) segmentCalls += 1;
    return originalSegment.call(this, input);
  };
  try {
    compileTimeline({
      meta: { ...meta, evidence: 'illustrative' },
      events: [{ id: 'event', at: '2026-01-01T00:00:00Z', title: longToken, kind: 'change' }],
    }).renderSvg();
    compileTree({ meta, nodes: [{ id: 'root', label: longToken }] }).renderSvg();
  } finally {
    Intl.Segmenter.prototype.segment = originalSegment;
  }
  assert.equal(segmentCalls, 5);
});
