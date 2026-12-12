import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chartFromData } from '../archify/explainer/charts.mjs';
import { parseExplainer } from '../archify/explainer/parse.mjs';
import { parseValidatedExplainer } from '../archify/explainer/prepare.mjs';

const csv = 'name,throughput,p99\nA,100,1.5\nB,200,2.5\nC,300,3.5\n';

test('a horizontal bar @chart emits xychart-beta horizontal', () => {
  const { text } = chartFromData(Buffer.from(csv), 'perf.csv', {
    kind: 'bar', x: 'name', y: ['throughput'], orientation: 'horizontal',
  });
  assert.match(text, /^xychart-beta horizontal\n/);
});

test('series=[bar,line] picks each value column’s mark', () => {
  const { text } = chartFromData(Buffer.from(csv), 'perf.csv', {
    kind: 'bar', x: 'name', y: ['throughput', 'p99'], series: ['bar', 'line'],
  });
  assert.match(text, /^xychart-beta\n/);
  assert.match(text, /\n  bar "throughput" \[100, 200, 300\]/);
  assert.match(text, /\n  line "p99" \[1\.5, 2\.5, 3\.5\]/);
});

test('omitting orientation and series keeps the existing uniform vertical chart', () => {
  const { text } = chartFromData(Buffer.from(csv), 'perf.csv', {
    kind: 'bar', x: 'name', y: ['throughput', 'p99'],
  });
  assert.match(text, /^xychart-beta\n/);
  assert.match(text, /\n  bar "throughput"/);
  assert.match(text, /\n  bar "p99"/);
});

const draft = (chart) => `# Why did P99 jump? {#p99}\n\nOnly the slowest requests got slower.\n\n@meta locale=en\n\n## How did it move? {#week}\n\n${chart}\n`;
const messages = (parsed) => (parsed.diagnostics ?? []).map((d) => d.message);
const chartData = (parsed) => parsed.document?.panels?.[0]?.blocks?.[0]?.data;

test('the @chart directive carries orientation and series into the block', () => {
  const parsed = parseExplainer(draft('@chart type=bar data=perf.csv x=name y=throughput,p99 series=bar,line orientation=horizontal'));
  assert.deepEqual(messages(parsed), []);
  assert.deepEqual(chartData(parsed), {
    path: 'perf.csv', kind: 'bar', x: 'name', y: ['throughput', 'p99'],
    series: ['bar', 'line'], orientation: 'horizontal',
  });
});

test('the @chart directive rejects mismatched series, pie misuse and unknown orientation', () => {
  const cases = [
    ['@chart type=bar data=perf.csv x=name y=throughput series=bar,line', /one kind per value column/],
    ['@chart type=pie data=perf.csv x=name y=throughput series=bar', /pie chart plots one value column/],
    ['@chart type=pie data=perf.csv x=name y=throughput orientation=horizontal', /not pie/],
    ['@chart type=bar data=perf.csv x=name y=throughput orientation=diagonal', /horizontal or vertical/],
  ];
  for (const [chart, pattern] of cases) {
    assert.ok(messages(parseExplainer(draft(chart))).some((m) => pattern.test(m)), chart);
  }
});

test('a typed JSON draft rejects the same invalid chart combinations', () => {
  const json = (data) => JSON.stringify({
    schema_version: 1, diagram_type: 'explainer',
    meta: { id: 'm', title: 'T', locale: 'en' },
    answer: { summary: 'S' },
    panels: [{ id: 'p', title: 'P', blocks: [{ id: 'b', type: 'chart', title: 'c', data }] }],
    sources: [],
  });
  const codes = (data) => {
    try { parseValidatedExplainer(json(data)); return []; }
    catch (error) { return (error.archifyDiagnostics ?? []).map((d) => d.code); }
  };
  assert.deepEqual(codes({ path: 'p.csv', kind: 'bar', x: 'day', y: ['p50', 'p99'], series: ['bar', 'line'] }), []);
  assert.ok(codes({ path: 'p.csv', kind: 'bar', x: 'day', y: ['p50', 'p99'], series: ['line'] }).includes('explainer/chart-series'));
  assert.ok(codes({ path: 'p.csv', kind: 'pie', x: 'day', y: ['p50'], series: ['bar'] }).includes('explainer/chart-series'));
  assert.ok(codes({ path: 'p.csv', kind: 'pie', x: 'day', y: ['p50'], orientation: 'horizontal' }).includes('explainer/chart-orientation'));
});
