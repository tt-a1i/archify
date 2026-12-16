import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { compileTree } from '../archify/renderers/tree/render-tree.mjs';
import { compileTimeline } from '../archify/renderers/timeline/render-timeline.mjs';
import { renderSequence } from '../archify/renderers/sequence/render-sequence.mjs';
import { createScratchDirectory } from './helpers/scratch-directory.mjs';

const oversized = `e${'\u0301'.repeat(36)}`;
const clusters = ['👩‍🔬', '👍🏽', 'e\u0301', '漢\uFE0E', '字\uFE0F', 'ｶﾞ']
  .flatMap(cluster => Array(8).fill(cluster)).concat(oversized, 'Z');
const title = clusters.join('');
const meta = { title: 'Grapheme boundaries' };

function assertGraphemeBoundaries(lines, expectedClusters, expectedText = expectedClusters.join('')) {
  assert.ok(lines.length > 1, 'the text must wrap');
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

const tspanLines = svg => [...svg.matchAll(/<tspan\b[^>]*>([^<]*)<\/tspan>/gu)].map(([, line]) => line);

for (const [type, compile] of [
  ['Tree', () => compileTree({ meta, layout: { nodeW: 64, nodeMaxW: 64 }, nodes: [{ id: 'root', label: title }] })],
  ['Timeline', () => compileTimeline({
    meta: { ...meta, evidence: 'illustrative' },
    events: [{ id: 'event', at: '2026-01-01T00:00:00Z', title, kind: 'change' }],
  })],
]) {
  test(`${type} wraps hard tokens at whole grapheme boundaries`, () => {
    const lines = assertGraphemeBoundaries(tspanLines(compile().renderSvg()), clusters, title);
    assert.ok(lines.includes(oversized), 'a grapheme wider than the line must advance intact');
  });
}

test('Tree keeps half-width voiced katakana grapheme clusters intact across CJK breaks', () => {
  const halfWidthClusters = Array(20).fill('ｶﾞ');
  const svg = compileTree({
    meta, layout: { nodeW: 124, nodeMaxW: 124 },
    nodes: [{ id: 'root', label: halfWidthClusters.join('') }],
  }).renderSvg();
  assertGraphemeBoundaries(tspanLines(svg), halfWidthClusters);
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

test('Class hard-wraps whole graphemes and segments an 8,192-character member once', () => {
  const dir = createScratchDirectory(path.join(os.tmpdir(), 'archify-class-graphemes-'));
  const input = path.join(dir, 'class.json');
  const output = path.join(dir, 'class.html');
  const memberClusters = Array(24).fill('👩‍💻').concat(oversized, 'Z');
  const longToken = 'é'.repeat(8192);
  fs.writeFileSync(input, JSON.stringify({
    schema_version: 1, diagram_type: 'class', meta: { ...meta, viewBox: [640, 12000] },
    types: [{ id: 'sample', kind: 'class', label: 'Sample', pos: [40, 100], width: 160,
      attributes: [{ name: memberClusters.join('') }, { name: longToken }] }],
    relationships: [],
  }));
  const renderer = new URL('../archify/renderers/class/render-class.mjs', import.meta.url);
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', `
    let longSegmentCalls = 0;
    const segment = Intl.Segmenter.prototype.segment;
    Intl.Segmenter.prototype.segment = function (text) {
      if (text.length > 1024) longSegmentCalls++;
      return segment.call(this, text);
    };
    process.argv.splice(1, 0, ${JSON.stringify(fileURLToPath(renderer))});
    await import(${JSON.stringify(renderer.href)});
    console.log(longSegmentCalls);
  `, input, output], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.equal(run.stdout.trim().split('\n').at(-1), '1');
  const html = fs.readFileSync(output, 'utf8');
  const lines = [...html.matchAll(/<text data-detail="context" data-class-member="attributes"[^>]*>(.*?)<\/text>/gu)]
    .map(([, line]) => line.replace(/<[^>]+>/g, ''));
  const firstEnd = lines.findIndex(line => line.endsWith('Z')) + 1;
  const firstMember = assertGraphemeBoundaries(lines.slice(0, firstEnd), memberClusters);
  assert.ok(firstMember.includes(oversized));
  assert.equal(lines.slice(firstEnd).join(''), longToken);
});

test('Sequence message notes keep keycaps whole and still break URLs after ASCII punctuation', () => {
  const keycaps = Array(30).fill('#️⃣');
  const url = 'https://api.example.com/v2/profile#preferences';
  const lines = note => tspanLines(renderSequence({
    meta: { ...meta, quality_profile: 'showcase', column_fit: 'fixed' },
    participants: ['a', 'b'].map(id => ({ id, label: id, type: 'backend' })),
    messages: [{ from: 'a', to: 'b', y: 160, label: 'Request', note }],
  }));
  assertGraphemeBoundaries(lines(keycaps.join('')), keycaps);
  const wrappedUrl = lines(url);
  assert.equal(wrappedUrl.join(''), url);
  assert.ok(wrappedUrl.slice(0, -1).some(line => line.endsWith('#')), wrappedUrl.join('\n'));
});

test('balancedLines avoids splitting dotted identifiers, number-unit measures, and leading middle dots', async () => {
  const { balancedLines } = await import('../archify/renderers/shared/wrapped-lines.mjs');
  const ident = balancedLines('写入 run.json 报告', 88, 11);
  assert.equal(ident.join(''), '写入 run.json 报告');
  assert.ok(ident.some(line => line.includes('run.json')), ident.join(' | '));
  const measure = balancedLines('扫描 13 个模块', 72, 11);
  assert.equal(measure.join(''), '扫描 13 个模块');
  assert.ok(measure.some(line => line.includes('13 个')), measure.join(' | '));
  const dot = balancedLines('检查配置 · 启动后台服务进程', 100, 11);
  assert.equal(dot.join(''), '检查配置 · 启动后台服务进程');
  assert.ok(dot.slice(1).every(line => !/^\s*[·•]/.test(line)), dot.join(' | '));
  const { stationLines } = await import('../archify/renderers/shared/wrapped-lines.mjs');
  const flag = stationLines('仅预览 · --dry-run 为真', 16);
  assert.equal(flag.join(''), '仅预览 · --dry-run 为真');
  assert.ok(flag.some(line => line.includes('--dry-run')), flag.join(' | '));
});
