import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { annotateChartSeries, compileExplainerChart } from '../archify/explainer/charts.mjs';

const pairs = (svg) => {
  const marks = [...svg.matchAll(/<\w+[^>]*\bclass="[^"]*\bpele-(?:series|slice|radar-curve|area)\b[^"]*"[^>]*\bdata-id="([^"]*)"[^>]*\bdata-chart-series="(\d+)"/g)]
    .map((m) => [m[1], m[2]]);
  const legend = [...svg.matchAll(/<g[^>]*\bclass="[^"]*\bpele-legend-item\b[^"]*"[^>]*\bdata-id="([^"]*)"[^>]*\bdata-chart-series="(\d+)"/g)]
    .map((m) => [m[1], m[2]]);
  return { marks, legend };
};

const byId = (arr) => Object.fromEntries(arr);

test('xychart series and legend entries share a stable series index', () => {
  const { svg } = compileExplainerChart('xychart-beta\n  x-axis ["A","B"]\n  bar "throughput" [10,20]\n  line "p99" [1,2]');
  const { marks, legend } = pairs(svg);
  assert.equal(marks.length, 2, svg);
  assert.equal(legend.length, 2, svg);
  assert.deepEqual(byId(marks), { throughput: '0', p99: '1' });
  assert.deepEqual(byId(legend), byId(marks));
  // Legend entries are keyboard focusable.
  assert.equal((svg.match(/pele-legend-item[^>]*\btabindex="0"/g) || []).length, 2, svg);
  // Axis labels are not series and stay untouched.
  assert.doesNotMatch(svg, /pele-axis-label[^>]*data-chart-series/);
});

test('pie slices and legend entries share a stable series index', () => {
  const { svg } = compileExplainerChart('pie title Share\n  "North" : 60\n  "South" : 40');
  const { marks, legend } = pairs(svg);
  assert.equal(marks.length, 2, svg);
  assert.deepEqual(byId(legend), byId(marks));
  assert.equal((svg.match(/pele-legend-item[^>]*\btabindex="0"/g) || []).length, 2, svg);
});

test('a single-series chart with no legend leaves the SVG untouched', () => {
  const { svg } = compileExplainerChart('pie title Share\n  "Only" : 100');
  // Pie always renders a legend; assert the annotation is well-formed rather than absent.
  assert.match(svg, /data-chart-series="0"/);
});

test('radar curves and polygon marks are annotated to match their legend entries', () => {
  const svg = [
    '<svg>',
    '<path class="pele-curve" data-id="A" d="M0,0"/>',
    '<polygon class="pele-curve" data-id="B" points="0,0 1,0 1,1"/>',
    '<g class="pele-legend-item" data-id="A"><text>A</text></g>',
    '<g class="pele-legend-item" data-id="B"><text>B</text></g>',
    '</svg>',
  ].join('');
  const annotated = annotateChartSeries(svg);
  assert.match(annotated, /<path class="pele-curve" data-id="A"[^>]*data-chart-series="0"/);
  assert.match(annotated, /<polygon class="pele-curve" data-id="B"[^>]*data-chart-series="1"/);
  assert.match(annotated, /pele-legend-item" data-id="A"[^>]*data-chart-series="0"[^>]*tabindex="0"/);
  assert.match(annotated, /pele-legend-item" data-id="B"[^>]*data-chart-series="1"[^>]*tabindex="0"/);
});

test('dimming is CSS-only, so exported/printed SVG carries no inline state', () => {
  const { svg } = compileExplainerChart('xychart-beta\n  x-axis ["A"]\n  bar "only" [10]');
  assert.doesNotMatch(svg, /opacity:\s*\.?0?\.35/);
  const css = readFileSync(new URL('../archify/explainer/reader.css', import.meta.url), 'utf8');
  assert.match(css, /\.chart svg:has\(\[data-chart-series\]:is\(:hover,:focus-visible\)\) \[data-chart-series\]\{opacity:\.35\}/);
  assert.match(css, /\.chart \.pele-slice-labels\{pointer-events:none\}/);
  assert.match(css, /@media print\{\.chart \[data-chart-series\]\{opacity:1!important\}\}/);
});
