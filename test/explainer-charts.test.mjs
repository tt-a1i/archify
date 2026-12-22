import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const cli = path.resolve('archify/bin/archify.mjs');
const draft = chart => `# Why did P99 jump? {#p99}\n\nOnly the slowest requests got slower.\n\n@meta locale=en\n\n## How did the numbers move? {#shift}\n\n\`\`\`mermaid title="Before and after"\n${chart}\n\`\`\`\n`;
function finalize(t, chart) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-explainer-chart-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const input = path.join(dir, 'draft.md'), output = path.join(dir, 'page.html');
  fs.writeFileSync(input, draft(chart));
  const run = spawnSync(process.execPath, [cli, 'finalize', 'explainer', input, output, '--json'], { encoding: 'utf8', env: { ...process.env, ARCHIFY_UPDATE_CHECK_DISABLED: '1' } });
  return { status: run.status, receipt: JSON.parse(run.stdout), html: fs.existsSync(output) ? fs.readFileSync(output, 'utf8') : null };
}

test('explainer chart fences render static themed SVG without shipping the chart library', t => {
  const { status, html } = finalize(t, 'xychart-beta\n  x-axis ["Before", "After"]\n  bar [80, 600]');
  assert.equal(status, 0);
  const figure = html.match(/<figure class="chart"[\s\S]*?<\/figure>/)[0];
  assert.match(figure, /<svg\b[^>]*class="pele pele-xychart"/);
  assert.match(figure, /<figcaption>Before and after<\/figcaption>/);
  assert.doesNotMatch(html, /registerDiagram|PeleError/);
});

test('explainer chart fences send native diagram types to shorthand and locate syntax errors', t => {
  for (const [chart, native] of [
    ['flowchart LR\n  A --> B', 'workflow'],
    ['treeView-beta\n  a\n    b', 'tree'],
    ['mindmap\n  a', 'tree'],
    ['gantt\n  title Plan\n  section Build\n  Draft :a1, 2026-01-05, 3d', 'timeline'],
  ]) {
    const result = finalize(t, chart);
    assert.notEqual(result.status, 0);
    assert.ok(result.receipt.diagnostics.some(d => d.code === 'explainer/chart'
      && d.message.includes(`native ${native}`) && d.subject.line === 10), chart);
    assert.ok(result.receipt.diagnostics.some(d => d.supportedFixes?.some(fix => fix.includes(`@${native} id=...`))), chart);
    assert.equal(result.html, null);
    if (chart.startsWith('gantt')) {
      const message = result.receipt.diagnostics.find(d => d.code === 'explainer/chart').message;
      assert.match(message, /calendar dates \(YYYY-MM-DD\)/);
      assert.doesNotMatch(message, /waterfall/, 'waterfall spans are us, ms or s, not calendar time');
    }
  }
  const broken = finalize(t, 'pie title Share\n  "A" : abc');
  assert.ok(broken.receipt.diagnostics.some(d => d.code === 'explainer/chart' && d.subject.line === 11));
  assert.equal(broken.html, null);
  for (const chart of ['pie\n  "a": 1\n\n  "b": x', 'pie\nshowData\n  "a": 1\n  "b": x']) {
    const failure = finalize(t, chart);
    assert.notEqual(failure.status, 0);
    assert.ok(failure.receipt.diagnostics.some(d => d.code === 'explainer/chart'
      && d.subject.line === 13 && /line 4\b/.test(d.message)));
    assert.equal(failure.html, null);
  }
});

test('explainer chart CJK axis titles stand upright and task lists become checklists', t => {
  const { status, html } = finalize(t, 'xychart-beta\n  x-axis ["前", "后"]\n  y-axis "延迟（毫秒）" 0 --> 700\n  bar [80, 600]\n```\n\n- [ ] 核对押金条款\n- [x] 拍下水电读数\n\n```text\nx');
  assert.equal(status, 0);
  assert.match(html, /<text[^>]*writing-mode="vertical-rl"[^>]*>延迟（毫秒）<\/text>/);
  assert.match(html, /<ul class="checklist"><li><label><input type="checkbox"><span>核对押金条款<\/span><\/label><\/li><li><label><input type="checkbox"><span>拍下水电读数<\/span>/);
  const mixed = finalize(t, 'pie\n  "A" : 1\n```\n\n- [ ] Task\n- Plain\n\n```text\nx');
  assert.ok(mixed.receipt.diagnostics.some(d => d.code === 'explainer/parse-list' && /checklist/.test(d.message)));
});

test('explainer charts label bar values and give pie slices their value and share', t => {
  const bars = finalize(t, 'xychart-beta\n  x-axis ["Before", "After"]\n  bar [80, 600]');
  assert.match(bars.html, /<text[^>]*>600<\/text>/, 'bars carry their value');
  const pie = finalize(t, 'pie showData\n  "Viewer" : 0.8\n  "字体" : 0.2');
  assert.match(pie.html, /Viewer · 0\.8 \(80%\)/);
  assert.match(pie.html, /字体 · 0\.2（20%）/);
  assert.doesNotMatch(pie.html, /\[0\.8\]/);
});

test('configured pie legends retain each value and share', async () => {
  const { compileExplainerChart } = await import('../archify/explainer/charts.mjs');
  const prefixes = [
    '%% A comment before the chart\n',
    '---\nconfig:\n  pie:\n    legendPosition: bottom\n---\n',
    '%%{init: {"pie":{"legendPosition":"bottom"}}}%%\n',
  ];
  for (const prefix of prefixes) {
    const result = compileExplainerChart(prefix + 'pie showData\n  "A & B" : 20\n  "字体" : 80');
    assert.equal(result.error, undefined, prefix);
    assert.match(result.svg, /A &amp; B · 20 \(20%\)/, 'configuration must not remove the numerical legend');
    assert.match(result.svg, /字体 · 80（80%）/);
    assert.doesNotMatch(result.svg, /\[20\]|\[80\]/, 'showData must not duplicate the values');
  }
});

test('pie legend decoration preserves accepted category identity', async () => {
  const { compileExplainerChart } = await import('../archify/explainer/charts.mjs');
  // The pie parser keeps the first value for a repeated category. Decorating the label
  // must not turn a later occurrence into a different slice or change the total.
  const result = compileExplainerChart('pie\n  "A":1\n  "A":9\n  "B":1');
  assert.equal(result.error, undefined);
  assert.match(result.svg, /A · 1 \(50%\)/);
  assert.match(result.svg, /B · 1 \(50%\)/);
  assert.doesNotMatch(result.svg, /A · 9/);
});

test('a data chart reads its CSV next to the draft, freezes it, and names a missing column', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-explainer-data-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'latency.csv'), 'day,p50,p99\nMon,78,82\nTue,79,600\n');
  const run = draft => { const input = path.join(dir, 'draft.md'), output = path.join(dir, 'page.html'); fs.writeFileSync(input, draft); const r = spawnSync(process.execPath, [cli, 'finalize', 'explainer', input, output, '--json'], { encoding: 'utf8', env: { ...process.env, ARCHIFY_UPDATE_CHECK_DISABLED: '1' } }); return { status: r.status, receipt: JSON.parse(r.stdout), html: fs.existsSync(output) ? fs.readFileSync(output, 'utf8') : '' }; };
  const page = draft => `# Why did P99 jump?\n\nOnly the slowest requests got slower.\n\n@meta locale=en\n\n## How did it move? {#week}\n\n${draft}\n`;
  const ok = run(page('@chart type=bar data=latency.csv x=day y=p50,p99 unit=ms title="Week"'));
  assert.equal(ok.status, 0, JSON.stringify(ok.receipt.diagnostics));
  assert.match(ok.html, /<svg\b[^>]*class="pele pele-xychart"/);
  assert.match(ok.html, /<text[^>]*>600<\/text>/);
  assert.ok(ok.receipt.diagnostics.length === 0);
  const missing = run(page('@chart type=bar data=latency.csv x=day y=p95'));
  assert.notEqual(missing.status, 0);
  const missingColumn = missing.receipt.diagnostics.find(d => /no column "p95"/.test(d.message));
  const example = '@chart type=bar data=latency.csv x=day y=p50,p99';
  assert.equal(missingColumn?.evidence.example, example);
  assert.deepEqual(missingColumn.supportedFixes, [example]);

  fs.writeFileSync(path.join(dir, 'latency.csv'), 'day,p50,p99\nMon,78,"1,25"\n');
  const ambiguous = run(page('@chart type=bar data=latency.csv x=day y=p50,p99'));
  assert.equal(ambiguous.status, 1);
  assert.equal(ambiguous.html, ok.html);
  const issue = ambiguous.receipt.diagnostics.find(d => d.code === 'explainer/chart-data');
  assert.equal(issue?.subject.component, 'chart');
  assert.match(issue.message, /^Column "p99" in data row 1 needs a single numeric value/);
  assert.equal(issue.evidence.example, example);
  assert.deepEqual(issue.supportedFixes, ['Confirm the recorded number in the source and write it as a decimal scalar.']);
});

test('showcase data charts require scalar values and unambiguous number grouping', async () => {
  const { chartFromData, compileExplainerChart } = await import('../archify/explainer/charts.mjs');
  const bar = { kind: 'bar', x: 'day', y: ['value'] };
  for (const [file, data, legacy] of [
    ['values.json', '[{"day":"Mon","value":[1,2]}]', /\[12\]/],
    ['values.json', '[{"day":"Mon","value":{"a":1}}]', /non-numeric/],
    ['values.json', '[{"day":"Mon","value":true}]', /non-numeric/],
    ['values.csv', 'day,value\nMon,"1,25"\n', /\[125\]/],
    ['values.csv', 'day,value\nMon,"12,34,567"\n', /\[1234567\]/],
  ]) {
    const bytes = Buffer.from(data);
    const standard = chartFromData(bytes, file, bar, { quality: 'standard' });
    assert.match(standard.text ?? standard.error, legacy, data);
    assert.deepEqual(chartFromData(bytes, file, bar, { quality: 'showcase' }), {
      error: 'Column "value" in data row 1 needs a single numeric value with unambiguous decimal and grouping separators.',
      fix: 'Confirm the recorded number in the source and write it as a decimal scalar.',
    });
  }

  const csv = Buffer.from('day,value\nMon,"1,234"\nMon," +2,345.67e-1 "\n');
  const grouped = chartFromData(csv, 'values.csv', bar, { quality: 'showcase' });
  assert.deepEqual(grouped, chartFromData(csv, 'values.csv', bar, { quality: 'standard' }));
  assert.equal(grouped.text, 'xychart-beta\n  x-axis ["Mon", "Mon"]\n  bar "value" [1234, 234.567]');
  assert.match(compileExplainerChart(grouped.text).svg, /class="pele pele-xychart"/);
  const infinite = Buffer.from('[{"day":"Mon","value":1e309}]');
  assert.match(chartFromData(infinite, 'values.json', bar, { quality: 'showcase' }).error, /non-numeric value/);
});

test('showcase pies reject duplicate display labels and retain distinct slices', async () => {
  const { chartFromData, compileExplainerChart } = await import('../archify/explainer/charts.mjs');
  const options = { kind: 'pie', x: 'category', y: ['value'] };
  const pie = (data, quality) => chartFromData(Buffer.from(data), 'pie.csv', options, { quality });
  const duplicate = 'category,value\nPaid users,60\nOther,10\n Paid  users ,30\n';
  assert.match(compileExplainerChart(pie(duplicate, 'standard').text).svg, /Paid users · 60 \(86%\)/);
  assert.deepEqual(pie(duplicate, 'showcase'), {
    error: 'Data rows 1 and 3 have the same pie label after display normalization.',
    fix: 'Confirm the intended categories, then distinguish their labels or supply one verified total for that category.',
  });
  const distinct = 'category,value\nPaid users,90\nOther,10\n';
  const chart = pie(distinct, 'showcase');
  assert.deepEqual(chart, pie(distinct, 'standard'));
  const { svg } = compileExplainerChart(chart.text);
  assert.match(svg, /Paid users · 90 \(90%\)/);
  assert.match(svg, /Other · 10 \(10%\)/);
});

test('a blank data cell is missing data, never drawn as zero', async () => {
  const { chartFromData } = await import('../archify/explainer/charts.mjs');
  for (const [file, bytes] of [['a.csv', 'day,p99\nMon,80\nTue,\n'], ['a.json', '[{"day":"Mon","p99":80},{"day":"Tue","p99":null}]'], ['b.json', '[{"day":"Mon","p99":80},{"day":"Tue"}]']]) {
    const result = chartFromData(Buffer.from(bytes), file, { kind: 'bar', x: 'day', y: ['p99'] });
    assert.equal(result.text, undefined, file);
    assert.match(result.error, /empty in data row 2/, file);
    assert.deepEqual(chartFromData(Buffer.from(bytes), file, { kind: 'bar', x: 'day', y: ['p99'] }, { quality: 'showcase' }), result);
  }
  assert.match(chartFromData(Buffer.from('k,v\nA,60\nB,40\n'), 'a.csv', { kind: 'pie', x: 'k', y: ['v'] }).text, /"A" : 60\n {2}"B" : 40/);
});


test('pie diagnostics retain authored blank and showData lines', async () => {
  const { compileExplainerChart } = await import('../archify/explainer/charts.mjs');
  for (const newline of ['\n', '\r\n']) {
    for (const lines of [
      ['pie', '  "a" : 1', '', '  "b": x'],
      ['pie', 'showData', '  "a": 1', '  "b": x'],
      ['pie showData', '  "a": 1', '', '  "b": x'],
      ['pie', '  "a": 1', '', '', '  "b": x'],
      ['pie', '  "a":', '1', '  "b": x'],
      ['pie', '  "a"', ': 1', '  "b": x'],
    ]) {
      const result = compileExplainerChart(lines.join(newline));
      assert.equal(result.line, lines.length, JSON.stringify(lines));
      assert.match(result.error, new RegExp(`line ${lines.length}\\b`));
      assert.equal(result.svg, undefined);
    }
  }
  const canonical = compileExplainerChart('pie\n  "A":60\n  "B":40').svg;
  assert.equal(typeof canonical, 'string');
  for (const input of [
    'pie showData\n  "A":60\n  "B":40',
    'pie\nshowData\n  "A":60\n  "B":40',
    'pie\n  "A":60\n\n  "B":40',
    'pie\n  "A":\n60\n  "B":40',
    'pie\n  "A"\n:60\n  "B":40',
  ]) {
    assert.equal(compileExplainerChart(input).svg, canonical);
    assert.equal(compileExplainerChart(input.replaceAll('\n', '\r\n')).svg, canonical);
  }
});

test('a chart keeps every category label, so short names stay horizontal', async () => {
  const { compileExplainerChart } = await import('../archify/explainer/charts.mjs');
  const chart = compileExplainerChart('xychart-beta\n  x-axis ["周一晨跑", "周二游泳", "周三下午的测验", "周四排练", "周五接力赛", "周六家长会"]\n  bar [80, 90, 70, 60, 88, 40]');
  for (const name of ['周一晨跑', '周二游泳', '周三下午的测验', '周四排练', '周五接力赛', '周六家长会']) assert.ok(chart.svg.includes(`>${name}</text>`), name);
  assert.match(chart.svg, / writing-mode="vertical-rl">周三下午的测验<\/text>/);
  for (const name of ['周一晨跑', '周六家长会']) assert.match(chart.svg, new RegExp(` text-anchor="middle">${name}</text>`), name);
  assert.ok(Number(chart.svg.match(/viewBox="0 0 480 (\d+)"/)[1]) > 300, 'the taller labels stay inside the viewBox');
  assert.ok(chart.height > 300);
});

test('long Latin category labels hang at -45 degrees without leaving the viewBox', async () => {
  const { compileExplainerChart } = await import('../archify/explainer/charts.mjs');
  const chart = compileExplainerChart('xychart-beta\n  x-axis ["Before release", "After the slow path", "P99 tail latency", "Mean response", "Median response", "Throughput drop", "Error budget", "Queue delay"]\n  bar [80, 90, 600, 70, 75, 40, 20, 55]');
  for (const name of ['Before release', 'After the slow path', 'Throughput drop', 'Queue delay']) {
    assert.equal([...chart.svg.matchAll(new RegExp(`>${name}</text>`, 'g'))].length, 1, name);
  }
  assert.match(chart.svg, /transform="rotate\(-45 [\d.]+ [\d.]+\)">After the slow path<\/text>/);
  const height = Number(chart.svg.match(/viewBox="(-?[\d.]+) (-?[\d.]+) (-?[\d.]+) (-?[\d.]+)"/)[4]);
  assert.ok(height > 260, 'the diagonals extend the viewBox');
  const edge = compileExplainerChart('xychart-beta\n  x-axis ["A very long category label that reaches past the left edge", "Short"]\n  bar [80, 600]');
  assert.ok(Number(edge.svg.match(/viewBox="(-?[\d.]+) /)[1]) < 0, 'a diagonal that crosses x=0 widens the viewBox left');
  assert.ok(edge.width > 480);
  assert.match(edge.svg, />A very long category label that reaches past the left edge<\/text>/);
});

test('short xychart categories and horizontal xycharts keep their existing labels', async () => {
  const { compileExplainerChart } = await import('../archify/explainer/charts.mjs');
  const short = compileExplainerChart('xychart-beta\n  x-axis ["前", "后"]\n  bar [80, 600]');
  assert.doesNotMatch(short.svg, /writing-mode|rotate\(-45/);
  assert.match(short.svg, /viewBox="0 0 480 260"/);
  assert.doesNotMatch(short.svg, /pele-legend/);
  const named = compileExplainerChart('xychart-beta\n  x-axis ["前", "后"]\n  bar "改之前" [80, 600]\n  bar "改完后" [70, 500]');
  assert.match(named.svg, /pele-legend/);
  assert.match(named.svg, />改之前<\/text>/);
  assert.match(named.svg, />改完后<\/text>/);
  const horizontal = compileExplainerChart('xychart-beta horizontal\n  x-axis ["星期三下午的数学小测验", "星期四早上的语文默写", "星期五的家长会", "星期六的运动会"]\n  bar [80, 90, 70, 60]');
  for (const name of ['星期三下午的数学小测验', '星期四早上的语文默写', '星期五的家长会', '星期六的运动会']) assert.ok(horizontal.svg.includes(`>${name}</text>`), name);
  assert.doesNotMatch(horizontal.svg, /writing-mode|rotate\(-45/);
  assert.match(horizontal.svg, /viewBox="0 0 480 260"/);
});

test('a crowded horizontal chart grows tall enough to keep every category name', async () => {
  const { chartFromData, compileExplainerChart } = await import('../archify/explainer/charts.mjs');
  const names = Array.from({ length: 20 }, (_, index) => `N${String(index + 1).padStart(2, '0')}`);
  const rows = names.map((name, index) => `${name},${index + 1}`).join('\n');
  const built = chartFromData(Buffer.from(`name,latency\n${rows}\n`), 'latency.csv', {
    kind: 'bar', x: 'name', y: ['latency'], orientation: 'horizontal',
  });
  assert.equal(built.error, undefined);
  const chart = compileExplainerChart(built.text);
  assert.equal(chart.error, undefined);
  for (const name of names) assert.equal([...chart.svg.matchAll(new RegExp(`>${name}</text>`, 'g'))].length, 1, name);
  const fontSize = Number(chart.svg.match(/class="pele-axis-labels" font-size="([\d.]+)"/)[1]);
  const ys = [...chart.svg.matchAll(/<text\b[^>]* y="([\d.]+)" text-anchor="end">N\d{2}<\/text>/g)].map(match => Number(match[1]));
  assert.equal(ys.length, names.length);
  const gap = Math.min(...ys.slice(1).map((y, index) => y - ys[index]));
  assert.ok(gap + 1e-6 >= fontSize, `names stay a line apart (${gap}px, font ${fontSize}px)`);
  const height = Number(chart.svg.match(/viewBox="0 0 480 ([\d.]+)"/)[1]);
  assert.ok(height > 260 && height < 460, `only this chart grows, height ${height}`);
  assert.equal(chart.height, height);
  assert.match(chart.svg, />latency<\/text>/);
  assert.doesNotMatch(chart.svg, /writing-mode|rotate\(-45/);
  const roomy = compileExplainerChart(`xychart-beta horizontal\n  x-axis [${names.slice(0, 12).map(name => JSON.stringify(name)).join(', ')}]\n  bar [${names.slice(0, 12).map((_, index) => index + 1).join(', ')}]\n`);
  assert.match(roomy.svg, /viewBox="0 0 480 260"/);
  for (const name of names.slice(0, 12)) assert.equal([...roomy.svg.matchAll(new RegExp(`>${name}</text>`, 'g'))].length, 1, name);
  const vertical = compileExplainerChart(`xychart-beta\n  x-axis [${names.map(name => JSON.stringify(name)).join(', ')}]\n  bar [${names.map((_, index) => index + 1).join(', ')}]\n`);
  for (const name of names) assert.equal([...vertical.svg.matchAll(new RegExp(`>${name}</text>`, 'g'))].length, 1, name);
  const verticalHeight = Number(vertical.svg.match(/viewBox="0 0 480 ([\d.]+)"/)[1]);
  assert.ok(verticalHeight < 300, `a vertical chart does not take the horizontal height, ${verticalHeight}`);
  const wrapped = chartFromData(Buffer.from('name,latency\n"North\ncampus",1\nWest,2\nEast,3\nSouth,4\n'), 'latency.csv', {
    kind: 'bar', x: 'name', y: ['latency'], orientation: 'horizontal',
  });
  const wrappedChart = compileExplainerChart(wrapped.text);
  assert.equal(wrappedChart.error, undefined);
  assert.match(wrappedChart.svg, /viewBox="0 0 480 260"/);
  assert.match(wrappedChart.svg, />North</);
  assert.match(wrappedChart.svg, />campus</);
  const longNames = names.slice();
  longNames[3] = 'A much longer category name that has to wrap';
  const mixedWrap = chartFromData(Buffer.from(`name,latency\n${longNames.map((name, index) => `${name},${index + 1}`).join('\n')}\n`), 'latency.csv', {
    kind: 'bar', x: 'name', y: ['latency'], orientation: 'horizontal',
  });
  const mixedWrapChart = compileExplainerChart(mixedWrap.text);
  assert.equal(mixedWrapChart.error, undefined);
  for (const name of [...names.slice(0, 3), ...names.slice(4)]) {
    assert.equal([...mixedWrapChart.svg.matchAll(new RegExp(`>${name}</text>`, 'g'))].length, 1, name);
  }
  assert.match(mixedWrapChart.svg, />A much longer category<\/tspan>/);
  assert.match(mixedWrapChart.svg, />name that has to wrap<\/tspan>/);
  assert.ok(Number(mixedWrapChart.svg.match(/viewBox="0 0 480 ([\d.]+)"/)[1]) > 260);
});

test('a negative bar at the axis minimum keeps its value clear of the category name', async () => {
  const { chartFromData, compileExplainerChart } = await import('../archify/explainer/charts.mjs');
  const texts = (svg, pattern) => [...svg.matchAll(pattern)].map(match => ({ x: Number(match[1]), text: match[2] }));
  // 0.7em per character bounds every glyph these labels use at any of the chart font sizes.
  const clearOfDataLabel = (chart, category, value) => {
    const names = texts(chart.svg, /<text x="([\d.-]+)" y="[\d.]+" text-anchor="end">(North|South)<\/text>/gu);
    const values = texts(chart.svg, /<text x="([\d.-]+)" y="[\d.]+" text-anchor="end">(-?\d+)<\/text>/gu);
    const name = names.find(item => item.text === category);
    const label = values.find(item => item.text === value);
    assert.ok(name && label, `${category} / ${value}`);
    assert.ok(name.x + 2 <= label.x - value.length * 7, `${category} ends at ${name.x}, ${value} starts near ${label.x - value.length * 7}`);
  };
  const built = chartFromData(Buffer.from('name,value\nNorth,-40\nSouth,-20\n'), 'values.csv', {
    kind: 'bar', x: 'name', y: ['value'], orientation: 'horizontal',
  });
  assert.equal(built.error, undefined);
  const chart = compileExplainerChart(built.text);
  assert.equal(chart.error, undefined);
  clearOfDataLabel(chart, 'North', '-40');
  clearOfDataLabel(chart, 'South', '-20');
  const box = chart.svg.match(/viewBox="([\d.-]+) [\d.-]+ ([\d.]+) [\d.]+"/);
  assert.ok(Number(box[1]) < 0 && Number(box[2]) === 480 - Number(box[1]), `only the left edge grows: ${box[0]}`);
  assert.equal(chart.width, Number(box[2]));

  const positive = compileExplainerChart(chartFromData(Buffer.from('name,value\nNorth,40\nSouth,20\n'), 'values.csv', {
    kind: 'bar', x: 'name', y: ['value'], orientation: 'horizontal',
  }).text);
  assert.match(positive.svg, /viewBox="0 0 480 260"/, 'positive bars need no room');
  const vertical = compileExplainerChart(chartFromData(Buffer.from('name,value\nNorth,-40\nSouth,-20\n'), 'values.csv', {
    kind: 'bar', x: 'name', y: ['value'],
  }).text);
  assert.doesNotMatch(vertical.svg, /viewBox="-/, 'vertical negative bars keep their labels below the axis');

  const wrappedBuilt = chartFromData(Buffer.from('name,value\n"North\ncampus",-40\nSouth,-20\n'), 'values.csv', {
    kind: 'bar', x: 'name', y: ['value'], orientation: 'horizontal',
  });
  const wrapped = compileExplainerChart(wrappedBuilt.text);
  assert.equal(wrapped.error, undefined);
  const stackX = Number(wrapped.svg.match(/<tspan x="([\d.-]+)"[^>]*>campus<\/tspan>/u)?.[1]);
  const stackValue = texts(wrapped.svg, /<text x="([\d.-]+)" y="[\d.]+" text-anchor="end">(-40)<\/text>/gu)[0];
  assert.ok(Number.isFinite(stackX) && stackValue, 'wrapped stack and its value');
  assert.ok(stackX + 6 * 7.7 / 2 + 2 <= stackValue.x - 3 * 7, 'the widest wrapped line clears the value');

  const crowdedRows = Array.from({ length: 20 }, (_, index) => `N${String(index + 1).padStart(2, '0')},${index === 0 ? -20 : index + 1}`).join('\n');
  const crowded = compileExplainerChart(chartFromData(Buffer.from(`name,value\n${crowdedRows}\n`), 'values.csv', {
    kind: 'bar', x: 'name', y: ['value'], orientation: 'horizontal',
  }).text);
  assert.equal(crowded.error, undefined);
  for (let index = 1; index <= 20; index++) {
    const name = `N${String(index).padStart(2, '0')}`;
    assert.equal([...crowded.svg.matchAll(new RegExp(`>${name}</text>`, 'g'))].length, 1, name);
  }
  assert.match(crowded.svg, /viewBox="-/, 'a crowded chart with a negative minimum also grows left');
  assert.ok(Number(crowded.svg.match(/viewBox="[\d.-]+ 0 [\d.]+ ([\d.]+)"/)[1]) > 260, 'and taller for the names');
});

test('a shifted category name keeps the axis title beside it', async () => {
  const { compileExplainerChart } = await import('../archify/explainer/charts.mjs');
  const drawn = (title, name, value) => compileExplainerChart(`xychart-beta horizontal\n  x-axis "${title}" ["${name}"]\n  y-axis "Latency" -40 --> 40\n  bar [${value}]\n`);
  const anchorGap = (svg, titlePattern, name) => {
    const title = Number(svg.match(titlePattern)?.[1]);
    const label = Number(svg.match(new RegExp(`<text x="([\\d.-]+)" y="[\\d.]+" text-anchor="end">${name}</text>`))?.[1]);
    assert.ok(Number.isFinite(title) && Number.isFinite(label), name);
    return { title, label, gap: label - title };
  };
  const latinPositive = drawn('Service', 'API', 40);
  const latinNegative = drawn('Service', 'API', -40);
  const latinBefore = anchorGap(latinPositive.svg, /translate\(([\d.-]+),/, 'API');
  const latinAfter = anchorGap(latinNegative.svg, /translate\(([\d.-]+),/, 'API');
  assert.ok(latinAfter.title < latinBefore.title, 'the rotated title moves left with the name');
  assert.ok(Math.abs(latinAfter.gap - latinBefore.gap) < 0.05, 'the title keeps its gap beside the name');
  const valueTitle = svg => Number(svg.match(/<text x="([\d.-]+)" y="[\d.]+" text-anchor="middle">Latency<\/text>/)?.[1]);
  assert.ok(Math.abs(valueTitle(latinNegative.svg) - valueTitle(latinPositive.svg)) < 5, 'the value-axis title stays on the numeric axis');

  const cjkPositive = drawn('服务', '接口', 40);
  const cjkNegative = drawn('服务', '接口', -40);
  const upright = /<text x="([\d.-]+)" y="[\d.]+" text-anchor="middle" writing-mode="vertical-rl">/;
  const cjkBefore = anchorGap(cjkPositive.svg, upright, '接口');
  const cjkAfter = anchorGap(cjkNegative.svg, upright, '接口');
  assert.ok(cjkAfter.title < cjkBefore.title, 'the upright title moves left with the name');
  assert.ok(Math.abs(cjkAfter.gap - cjkBefore.gap) < 0.05, 'the upright title keeps its gap beside the name');
});

test('a shifted axis title keeps literal translate text in its label', async () => {
  const { compileExplainerChart } = await import('../archify/explainer/charts.mjs');
  const drawn = (title, name, value) => compileExplainerChart(`xychart-beta horizontal\n  x-axis "${title}" ["${name}"]\n  y-axis "Latency" -40 --> 40\n  bar [${value}]\n`);
  const titleGap = (svg, titlePattern, name, literal) => {
    assert.ok(svg.includes(`>${literal}</text>`), `label text stays ${literal}`);
    const title = Number(svg.match(titlePattern)?.[1]);
    const label = Number(svg.match(new RegExp(`<text x="([\\d.-]+)" y="[\\d.]+" text-anchor="end">${name}</text>`))?.[1]);
    assert.ok(Number.isFinite(title) && Number.isFinite(label), name);
    return { title, gap: label - title };
  };
  const latinPositive = drawn('translate(10,20)', 'API', 40);
  const latinNegative = drawn('translate(10,20)', 'API', -40);
  const latinBefore = titleGap(latinPositive.svg, /transform="translate\(([\d.-]+),/u, 'API', 'translate(10,20)');
  const latinAfter = titleGap(latinNegative.svg, /transform="translate\(([\d.-]+),/u, 'API', 'translate(10,20)');
  assert.ok(latinAfter.title < latinBefore.title, 'the rotated title still moves left with the name');
  assert.ok(Math.abs(latinAfter.gap - latinBefore.gap) < 0.05, 'the moved title keeps its gap beside the name');

  const cjkPositive = drawn('服务 translate(10,20)', '接口', 40);
  const cjkNegative = drawn('服务 translate(10,20)', '接口', -40);
  const upright = /<text x="([\d.-]+)" y="[\d.-]+" text-anchor="middle" writing-mode="vertical-rl">/u;
  const cjkBefore = titleGap(cjkPositive.svg, upright, '接口', '服务 translate(10,20)');
  const cjkAfter = titleGap(cjkNegative.svg, upright, '接口', '服务 translate(10,20)');
  assert.ok(cjkAfter.title < cjkBefore.title, 'the upright title still moves left with the name');
  assert.ok(Math.abs(cjkAfter.gap - cjkBefore.gap) < 0.05, 'the moved upright title keeps its gap beside the name');
});

test('a crowded label keeps dollar signs instead of treating them as replacements', async () => {
  const { chartFromData, compileExplainerChart } = await import('../archify/explainer/charts.mjs');
  const built = chartFromData(Buffer.from([
    'name,value',
    '"cost $& tax for the whole quarter",1',
    '"price $1 after the annual discount",2',
    '"US$\'EU tariff schedule",3',
    '"$$ total spend this year",4',
    '"plain label that also runs long",5',
    '"another crowded category",6',
    '',
  ].join('\n')), 'a.csv', { kind: 'bar', x: 'name', y: ['value'] });
  const chart = compileExplainerChart(built.text);
  assert.equal(chart.error, undefined);
  assert.match(chart.svg, />cost \$&amp; tax for the whole quarter<\/text>/);
  assert.match(chart.svg, />US\$'EU tariff schedule<\/text>/);
  assert.match(chart.svg, />\$\$ total spend this year<\/text>/);
  assert.doesNotMatch(chart.svg, /<\/g>amp;/);
  assert.equal(chart.svg.match(/<text\b/g).length, chart.svg.match(/<\/text>/g).length);
});

test('wide letters rotate and a vertical label with fullwidth punctuation stays inside the viewBox', async () => {
  const { compileExplainerChart } = await import('../archify/explainer/charts.mjs');
  const wide = compileExplainerChart('xychart-beta\n  x-axis ["WWWWWWWWWW", "MMMMMMMMMM", "iiiiiiiiii", "@@@@@@@@@@", "short", "ok"]\n  bar [1, 2, 3, 4, 5, 6]');
  assert.match(wide.svg, /transform="rotate\(-45 [\d.]+ [\d.]+\)">WWWWWWWWWW<\/text>/);
  assert.match(wide.svg, /transform="rotate\(-45 [\d.]+ [\d.]+\)">MMMMMMMMMM<\/text>/);
  assert.match(wide.svg, /text-anchor="middle">iiiiiiiiii<\/text>/);
  assert.match(wide.svg, /text-anchor="middle">ok<\/text>/);
  const labelY = name => Number(wide.svg.match(new RegExp(`<text x="[\\d.-]+" y="([\\d.]+)" text-anchor="middle">${name}</text>`, 'u'))[1]);
  assert.equal(labelY('ok'), labelY('iiiiiiiiii'), 'a fitting label stays on the axis instead of being read as the title');
  const full = compileExplainerChart('xychart-beta\n  x-axis ["一", "二", "星期三（下午）测验", "四", "五", "六"]\n  bar [1, 2, 3, 4, 5, 6]');
  const fontSize = Number(full.svg.match(/class="pele-axis-labels" font-size="([\d.]+)"/)[1]);
  const y = Number(full.svg.match(/<text\b[^>]* y="([\d.]+)"[^>]*writing-mode="vertical-rl">星期三（下午）测验<\/text>/)[1]);
  const [minY, height] = full.svg.match(/viewBox="[\d.-]+ ([\d.-]+) [\d.-]+ ([\d.-]+)"/).slice(1).map(Number);
  assert.ok(minY + height >= y + [...'星期三（下午）测验'].length * fontSize, 'every upright character stays inside the viewBox');
});

test('a y-axis title stays upright while the x-axis title moves down', async () => {
  const { compileExplainerChart } = await import('../archify/explainer/charts.mjs');
  const chart = compileExplainerChart('xychart-beta\n  x-axis "Quarter" ["a much longer first category", ok, B]\n  y-axis "Revenue" 0 --> 10\n  bar [1, 2, 3]');
  assert.match(chart.svg, /<g transform="translate\([\d.-]+,[\d.-]+\) rotate\(-90\)"><text x="0" y="[\d.-]+" text-anchor="middle">Revenue<\/text><\/g>/);
  const y = Number(chart.svg.match(/rotate\(-90\)"><text x="0" y="([\d.-]+)"/)[1]);
  const labelY = Number(chart.svg.match(/<text x="[\d.-]+" y="([\d.]+)" text-anchor="middle">B<\/text>/)[1]);
  const titleY = Number(chart.svg.match(/<text x="[\d.-]+" y="([\d.]+)" text-anchor="middle">Quarter<\/text>/)[1]);
  assert.ok(titleY > labelY, 'the x-axis title still clears the labels');
  assert.ok(y < labelY, 'the vertical title keeps its own place');
});

test('an x-axis title sits below rotated category labels', async () => {
  const { compileExplainerChart } = await import('../archify/explainer/charts.mjs');
  const chart = compileExplainerChart('xychart-beta\n  x-axis "Quarter" ["Before release", "After the slow path", "P99 tail latency", "Mean response", "Median response", "Throughput drop", "Error budget", "Queue delay"]\n  line [80, 90, 600, 70, 75, 40, 20, 55]');
  const titleY = Number(chart.svg.match(/<text x="[\d.-]+" y="([\d.]+)" text-anchor="middle">Quarter<\/text>/)[1]);
  const anchorY = Number(chart.svg.match(/transform="rotate\(-45 [\d.]+ ([\d.]+)\)">After the slow path<\/text>/)[1]);
  const fontSize = Number(chart.svg.match(/class="pele-axis-labels" font-size="([\d.]+)"/)[1]);
  assert.ok(titleY >= anchorY + 'After the slow path'.length * fontSize * 0.3, 'the title clears the diagonal labels');
  const short = compileExplainerChart('xychart-beta\n  x-axis "Quarter" ["a much longer first category", ok, B]\n  bar [1, 2, 3]');
  const labelY = name => Number(short.svg.match(new RegExp(`<text x="[\\d.-]+" y="([\\d.]+)" text-anchor="middle">${name}</text>`, 'u'))[1]);
  const shortTitleY = Number(short.svg.match(/<text x="[\d.-]+" y="([\d.]+)" text-anchor="middle">Quarter<\/text>/)[1]);
  assert.equal(labelY('B'), labelY('ok'), 'the last fitting label stays on the axis');
  assert.ok(shortTitleY > labelY('B') + fontSize, 'the title still clears the diagonal label');
  const [minY, height] = chart.svg.match(/viewBox="[\d.-]+ ([\d.-]+) [\d.-]+ ([\d.-]+)"/).slice(1).map(Number);
  assert.ok(minY + height >= titleY + fontSize * 0.3);
});

test('a wrapped category label hangs each line from its own baseline', async () => {
  const { chartFromData, compileExplainerChart } = await import('../archify/explainer/charts.mjs');
  const built = chartFromData(Buffer.from('name,value\n"North, ""east""\nSouth campus",60\n"West campus building",40\n"East annex",20\n"Central office",10\n"Headquarters",5\n"Remote crew",8\n'), 'a.csv', { kind: 'bar', x: 'name', y: ['value'] });
  const chart = compileExplainerChart(built.text);
  const north = chart.svg.match(/transform="rotate\(-45 [\d.]+ ([\d.]+)\)">North, &quot;east&quot;<\/text>/);
  const south = chart.svg.match(/transform="rotate\(-45 [\d.]+ ([\d.]+)\)">South campus<\/text>/);
  assert.ok(north && south);
  assert.ok(Number(south[1]) > Number(north[1]), 'the second line steps downward');
  const fontSize = Number(chart.svg.match(/class="pele-axis-labels" font-size="([\d.]+)"/)[1]);
  const [minY, height] = chart.svg.match(/viewBox="[\d.-]+ ([\d.-]+) [\d.-]+ ([\d.-]+)"/).slice(1).map(Number);
  assert.ok(minY + height >= Number(south[1]) + 'South campus'.length * fontSize * 0.45);
});

test('wide Hangul, emoji, ae, and shcha rotate while a short name stays horizontal', async () => {
  const { compileExplainerChart } = await import('../archify/explainer/charts.mjs');
  const hangul = compileExplainerChart('xychart-beta\n  x-axis ["가나다라마바사아", "화요일", "ok", "B", "C", "D"]\n  bar [1, 2, 3, 4, 5, 6]');
  assert.match(hangul.svg, /transform="rotate\(-45 [\d.]+ [\d.]+\)">가나다라마바사아<\/text>/);
  assert.match(hangul.svg, /text-anchor="middle">화요일<\/text>/);
  assert.doesNotMatch(hangul.svg, /writing-mode="vertical-rl">화요일/);
  const emoji = compileExplainerChart('xychart-beta\n  x-axis ["😀😀😀😀😀😀😀😀", "ok", "B", "C", "D", "E"]\n  bar [1, 2, 3, 4, 5, 6]');
  assert.match(emoji.svg, /transform="rotate\(-45 [\d.]+ [\d.]+\)">😀😀😀😀😀😀😀😀<\/text>/);
  const wide = compileExplainerChart('xychart-beta\n  x-axis ["ææææææææ", "ЩЩЩЩЩЩЩЩ", "ok", "B", "C", "D"]\n  bar [1, 2, 3, 4, 5, 6]');
  assert.match(wide.svg, /transform="rotate\(-45 [\d.]+ [\d.]+\)">ææææææææ<\/text>/);
  assert.match(wide.svg, /transform="rotate\(-45 [\d.]+ [\d.]+\)">ЩЩЩЩЩЩЩЩ<\/text>/);
  const month = compileExplainerChart('xychart-beta\n  x-axis ["Сентябрь", "январь", "ok", "B", "C", "D"]\n  bar [1, 2, 3, 4, 5, 6]');
  assert.match(month.svg, /text-anchor="middle">Сентябрь<\/text>/);
  assert.doesNotMatch(month.svg, /rotate\(-45[^>]*>Сентябрь/);
});

test('a restored second line stays below the axis and a diagonal clears the left edge', async () => {
  const { chartFromData, compileExplainerChart } = await import('../archify/explainer/charts.mjs');
  const built = chartFromData(Buffer.from('name,value\n"WWWWWWWWWWWWWWWW",1\n"North\nCampus",2\n"ok",3\n"B",4\n'), 'a.csv', { kind: 'bar', x: 'name', y: ['value'] });
  const chart = compileExplainerChart(built.text);
  const north = Number(chart.svg.match(/<tspan x="[\d.]+" y="([\d.]+)">North<\/tspan>/)[1]);
  const campus = Number(chart.svg.match(/<tspan x="[\d.]+" y="([\d.]+)">Campus<\/tspan>/)[1]);
  const ok = Number(chart.svg.match(/<text x="[\d.]+" y="([\d.]+)" text-anchor="middle">ok<\/text>/)[1]);
  assert.equal(north, ok, 'the first restored line stays on the axis');
  assert.ok(campus > north, 'the second line steps downward');
  const fontSize = Number(chart.svg.match(/class="pele-axis-labels" font-size="([\d.]+)"/)[1]);
  const [minY, height] = chart.svg.match(/viewBox="[\d.-]+ ([\d.-]+) [\d.-]+ ([\d.-]+)"/).slice(1).map(Number);
  assert.ok(minY + height >= campus + fontSize * 0.25, 'the second line stays inside the viewBox');
  const diagonal = compileExplainerChart('xychart-beta\n  x-axis ["ＡＢＣＤＥＦＧＨＩＪ", "ok", "B", "C", "D", "E"]\n  bar [1, 2, 3, 4, 5, 6]');
  const minX = Number(diagonal.svg.match(/viewBox="(-?[\d.]+)/)[1]);
  assert.ok(minX < -24.5, 'the diagonal stays inside the left edge');
});

test('an init directive that turns the chart horizontal keeps its numeric axis', async () => {
  const { compileExplainerChart } = await import('../archify/explainer/charts.mjs');
  const chart = compileExplainerChart('%%{init: {"xyChart": {"chartOrientation": "horizontal"}}}%%\n  xychart-beta\n  x-axis ["a much longer first category", "ok", "B", "C", "D", "E"]\n  bar [1, 2, 3, 4, 5, 6]');
  assert.equal(chart.error, undefined);
  assert.match(chart.svg, /text-anchor="middle">0<\/text>/, 'the value ticks stay numeric');
  assert.doesNotMatch(chart.svg, /text-anchor="middle">ok<\/text>/, 'no category name lands on the value axis');
  assert.doesNotMatch(chart.svg, /rotate\(-45|writing-mode="vertical-rl"/);
  for (const name of ['a much longer first category', 'ok', 'B', 'C', 'D', 'E']) {
    assert.equal([...chart.svg.matchAll(new RegExp(`>${name}</text>`, 'g'))].length, 1, name);
  }
  const headerWins = compileExplainerChart('%%{init: {"xyChart": {"chartOrientation": "horizontal"}}}%%\n  xychart-beta vertical\n  x-axis ["a much longer first category", "ok", "B", "C", "D", "E"]\n  bar [1, 2, 3, 4, 5, 6]');
  assert.match(headerWins.svg, /transform="rotate\(-45 [\d.]+ [\d.]+\)">a much longer first category<\/text>/, 'the header orientation still wins');
});

test('a frontmatter xyChart direction that turns the chart horizontal keeps its numeric axis', async () => {
  const { compileExplainerChart } = await import('../archify/explainer/charts.mjs');
  const chart = compileExplainerChart('---\nconfig:\n  xyChart:\n    chartOrientation: horizontal\n---\nxychart-beta\n  x-axis ["a much longer first category", "ok", "B", "C", "D", "E"]\n  bar [1, 2, 3, 4, 5, 6]');
  assert.equal(chart.error, undefined);
  assert.match(chart.svg, /text-anchor="middle">0<\/text>/, 'the value ticks stay numeric');
  assert.doesNotMatch(chart.svg, /text-anchor="middle">ok<\/text>/, 'no category name lands on the value axis');
  assert.doesNotMatch(chart.svg, /rotate\(-45|writing-mode="vertical-rl"/);
  assert.equal(Number(chart.svg.match(/viewBox="[\d.-]+ [\d.-]+ [\d.-]+ ([\d.]+)"/)?.[1]), 500, 'the chart keeps its own height');
  for (const name of ['a much longer first category', 'ok', 'B', 'C', 'D', 'E']) {
    assert.equal([...chart.svg.matchAll(new RegExp(`>${name}</text>`, 'g'))].length, 1, name);
  }
  const vertical = compileExplainerChart('---\nconfig:\n  xyChart:\n    chartOrientation: vertical\n---\nxychart-beta\n  x-axis ["a much longer first category", "ok", "B", "C", "D", "E"]\n  bar [1, 2, 3, 4, 5, 6]');
  assert.match(vertical.svg, /transform="rotate\(-45 [\d.]+ [\d.]+\)">a much longer first category<\/text>/, 'a vertical frontmatter chart still gets its labels fitted');
});

test('a quoted frontmatter key or a comment still keeps a horizontal numeric axis', async () => {
  const { compileExplainerChart } = await import('../archify/explainer/charts.mjs');
  const chartBody = 'xychart-beta\n  x-axis ["a much longer first category", "ok", "B", "C", "D", "E"]\n  bar [1, 2, 3, 4, 5, 6]';
  const sources = [
    ['quoted config', `---\n"config":\n  xyChart:\n    chartOrientation: horizontal\n---\n${chartBody}`],
    ['single quoted config', `---\n'config':\n  xyChart:\n    chartOrientation: horizontal\n---\n${chartBody}`],
    ['comment before xyChart', `---\nconfig:\n# Chart settings\n  xyChart:\n    chartOrientation: horizontal\n---\n${chartBody}`],
    ['quoted nested keys', `---\nconfig:\n  "xyChart":\n    "chartOrientation": horizontal\n---\n${chartBody}`],
    ['quoted flow config', `---\n"config": { xyChart: { chartOrientation: horizontal } }\n---\n${chartBody}`],
    ['quoted flow keys', `---\nconfig: { "xyChart": { "chartOrientation": horizontal } }\n---\n${chartBody}`],
    ['comment between keys', `---\nconfig:\n  xyChart:\n    chartOrientation: vertical\n# note\n    chartOrientation: horizontal\n---\n${chartBody}`],
  ];
  for (const [name, source] of sources) {
    const chart = compileExplainerChart(source);
    assert.equal(chart.error, undefined, name);
    assert.match(chart.svg, /text-anchor="middle">0<\/text>/, `${name} keeps numeric ticks`);
    assert.doesNotMatch(chart.svg, /text-anchor="middle">ok<\/text>/, `${name} does not move a category onto the value axis`);
    assert.doesNotMatch(chart.svg, /rotate\(-45|writing-mode="vertical-rl"/, name);
  }
  const vertical = compileExplainerChart(`---\n"config":\n  xyChart:\n    chartOrientation: vertical\n---\n${chartBody}`);
  assert.match(vertical.svg, /transform="rotate\(-45 [\d.]+ [\d.]+\)">a much longer first category<\/text>/, 'a quoted vertical config still gets its labels fitted');
});

test('a config key nested under another key does not turn the chart horizontal', async () => {
  const { compileExplainerChart } = await import('../archify/explainer/charts.mjs');
  const chart = compileExplainerChart('---\ntheme:\n  config:\n    xyChart:\n      chartOrientation: horizontal\n---\nxychart-beta\n  x-axis ["a much longer first category", "ok", "B", "C", "D", "E"]\n  bar [1, 2, 3, 4, 5, 6]');
  assert.match(chart.svg, /transform="rotate\(-45 [\d.]+ [\d.]+\)">a much longer first category<\/text>/, 'the nested key is not the chart direction, so the vertical labels are fitted');
});

test('a later xyChart config is the one the chart is drawn with', async () => {
  const { compileExplainerChart } = await import('../archify/explainer/charts.mjs');
  const chartBody = 'x-axis ["a much longer first category", "ok", "B", "C", "D", "E"]\n  bar [1, 2, 3, 4, 5, 6]';
  const horizontal = compileExplainerChart(`---\ntheme:\n  config:\n    xyChart:\n      chartOrientation: vertical\nconfig:\n  xyChart:\n    chartOrientation: horizontal\n---\nxychart-beta\n  ${chartBody}`);
  assert.match(horizontal.svg, /text-anchor="middle">0<\/text>/, 'the later horizontal config keeps numeric ticks');
  assert.doesNotMatch(horizontal.svg, /text-anchor="middle">ok<\/text>/);
  assert.doesNotMatch(horizontal.svg, /rotate\(-45|writing-mode="vertical-rl"/);
  const vertical = compileExplainerChart(`---\nconfig:\n  xyChart: {chartOrientation: horizontal}\n  xyChart:\n    chartOrientation: vertical\n---\nxychart-beta\n  ${chartBody}`);
  assert.match(vertical.svg, /transform="rotate\(-45 [\d.]+ [\d.]+\)">a much longer first category<\/text>/, 'the later vertical config still gets its labels fitted');
});

test('a frontmatter key named xychart does not hide a horizontal chart', async () => {
  const { compileExplainerChart } = await import('../archify/explainer/charts.mjs');
  const chart = compileExplainerChart('---\nconfig:\n  xyChart:\n    chartOrientation: horizontal\n  xychart: notes\n---\nxychart-beta\n  x-axis ["a much longer first category", "ok", "B", "C", "D", "E"]\n  bar [1, 2, 3, 4, 5, 6]');
  assert.match(chart.svg, /text-anchor="middle">0<\/text>/, 'the value ticks stay numeric');
  assert.doesNotMatch(chart.svg, /text-anchor="middle">ok<\/text>/);
  assert.doesNotMatch(chart.svg, /rotate\(-45|writing-mode="vertical-rl"/);
});

test('an init directive on the same line as the chart header follows the drawn chart', async () => {
  const { compileExplainerChart } = await import('../archify/explainer/charts.mjs');
  const chartBody = 'x-axis ["a much longer first category", "ok", "B", "C", "D", "E"]\n  bar [1, 2, 3, 4, 5, 6]';
  const horizontal = compileExplainerChart(`%%{init: {"xyChart": {"chartOrientation": "horizontal"}}}%% xychart-beta\n  ${chartBody}`);
  assert.match(horizontal.svg, /text-anchor="middle">0<\/text>/, 'a same-line horizontal init keeps numeric ticks');
  assert.doesNotMatch(horizontal.svg, /text-anchor="middle">ok<\/text>/);
  assert.doesNotMatch(horizontal.svg, /rotate\(-45|writing-mode="vertical-rl"/);
  const vertical = compileExplainerChart(`%%{init: {"theme": "neutral"}}%% xychart-beta\n  ${chartBody}`);
  assert.match(vertical.svg, /transform="rotate\(-45 [\d.]+ [\d.]+\)">a much longer first category<\/text>/, 'a same-line init without a direction still gets its labels fitted');
  const headerVertical = compileExplainerChart(`%%{init: {"theme": "neutral"}}%% xychart-beta vertical\n  ${chartBody}`);
  assert.match(headerVertical.svg, /transform="rotate\(-45 [\d.]+ [\d.]+\)">a much longer first category<\/text>/, 'a vertical word already on that line still gets its labels fitted');
  const headerHorizontal = compileExplainerChart(`%%{init: {"theme": "neutral"}}%% xychart-beta horizontal\n  ${chartBody}`);
  assert.match(headerHorizontal.svg, /text-anchor="middle">0<\/text>/, 'a horizontal word already on that line keeps numeric ticks');
  assert.doesNotMatch(headerHorizontal.svg, /text-anchor="middle">ok<\/text>/);
});

test('a horizontal chart whose header line also carries a title keeps its numeric axis', async () => {
  const { compileExplainerChart } = await import('../archify/explainer/charts.mjs');
  const chart = compileExplainerChart('---\nconfig:\n  xyChart:\n    chartOrientation: horizontal\n---\nxychart-beta title "Sales"\n  x-axis ["a much longer first category", "ok", "B", "C", "D", "E"]\n  bar [1, 2, 3, 4, 5, 6]');
  assert.match(chart.svg, /text-anchor="middle">0<\/text>/, 'the value ticks stay numeric');
  assert.doesNotMatch(chart.svg, /text-anchor="middle">ok<\/text>/);
  assert.doesNotMatch(chart.svg, /rotate\(-45|writing-mode="vertical-rl"/);
});

test('a top-level chartOrientation key does not override the drawn orientation', async () => {
  const { compileExplainerChart } = await import('../archify/explainer/charts.mjs');
  const topLevel = compileExplainerChart('---\nchartOrientation: horizontal\n---\nxychart-beta\n  x-axis ["a much longer first category", "ok", "B", "C", "D", "E"]\n  bar [1, 2, 3, 4, 5, 6]');
  assert.match(topLevel.svg, /transform="rotate\(-45 [\d.]+ [\d.]+\)">a much longer first category<\/text>/, 'Pele ignores the top-level key and draws vertical');
  const headerWins = compileExplainerChart('---\nconfig:\n  xyChart:\n    chartOrientation: horizontal\n---\nxychart-beta vertical\n  x-axis ["a much longer first category", "ok", "B", "C", "D", "E"]\n  bar [1, 2, 3, 4, 5, 6]');
  assert.match(headerWins.svg, /transform="rotate\(-45 [\d.]+ [\d.]+\)">a much longer first category<\/text>/, 'the header orientation still wins over frontmatter');
});

test('a repeated chartOrientation key in an init directive resolves to the last value', async () => {
  const { compileExplainerChart } = await import('../archify/explainer/charts.mjs');
  const chart = compileExplainerChart('%%{init: {"xyChart": {"chartOrientation": "vertical", "chartOrientation": "horizontal"}}}%%\nxychart-beta\n  x-axis ["a much longer first category", "ok", "B", "C", "D", "E"]\n  bar [1, 2, 3, 4, 5, 6]');
  assert.equal(chart.error, undefined);
  assert.match(chart.svg, /text-anchor="middle">0<\/text>/, 'the value ticks stay numeric');
  assert.doesNotMatch(chart.svg, /rotate\(-45|writing-mode="vertical-rl"/);
  assert.equal(Number(chart.svg.match(/viewBox="[\d.-]+ [\d.-]+ [\d.-]+ ([\d.]+)"/)?.[1]), 500, 'the chart keeps its own height');
  for (const name of ['a much longer first category', 'ok', 'B', 'C', 'D', 'E']) {
    assert.equal([...chart.svg.matchAll(new RegExp(`>${name}</text>`, 'g'))].length, 1, name);
  }
  const vertical = compileExplainerChart('%%{init: {"xyChart": {"chartOrientation": "horizontal", "chartOrientation": "vertical"}}}%%\nxychart-beta\n  x-axis ["a much longer first category", "ok", "B", "C", "D", "E"]\n  bar [1, 2, 3, 4, 5, 6]');
  assert.match(vertical.svg, /transform="rotate\(-45 [\d.]+ [\d.]+\)">a much longer first category<\/text>/, 'the last value draws vertical and still gets fitted');
});

test('a repeated chartOrientation key in frontmatter resolves to the last value', async () => {
  const { compileExplainerChart } = await import('../archify/explainer/charts.mjs');
  const chart = compileExplainerChart('---\nconfig:\n  xyChart:\n    chartOrientation: vertical\n    chartOrientation: horizontal\n---\nxychart-beta\n  x-axis ["a much longer first category", "ok", "B", "C", "D", "E"]\n  bar [1, 2, 3, 4, 5, 6]');
  assert.equal(chart.error, undefined);
  assert.match(chart.svg, /text-anchor="middle">0<\/text>/, 'the value ticks stay numeric');
  assert.doesNotMatch(chart.svg, /rotate\(-45|writing-mode="vertical-rl"/);
  assert.equal(Number(chart.svg.match(/viewBox="[\d.-]+ [\d.-]+ [\d.-]+ ([\d.]+)"/)?.[1]), 500, 'the chart keeps its own height');
  for (const name of ['a much longer first category', 'ok', 'B', 'C', 'D', 'E']) {
    assert.equal([...chart.svg.matchAll(new RegExp(`>${name}</text>`, 'g'))].length, 1, name);
  }
  const vertical = compileExplainerChart('---\nconfig:\n  xyChart:\n    chartOrientation: horizontal\n    chartOrientation: vertical\n---\nxychart-beta\n  x-axis ["a much longer first category", "ok", "B", "C", "D", "E"]\n  bar [1, 2, 3, 4, 5, 6]');
  assert.match(vertical.svg, /transform="rotate\(-45 [\d.]+ [\d.]+\)">a much longer first category<\/text>/, 'the last value draws vertical and still gets fitted');
});

test('a chartOrientation outside the xyChart config does not skip fitting', async () => {
  const { compileExplainerChart } = await import('../archify/explainer/charts.mjs');
  const rotated = /transform="rotate\(-45 [\d.]+ [\d.]+\)">a much longer first category<\/text>/u;
  const rootInit = compileExplainerChart('%%{init: {"chartOrientation": "horizontal"}}%%\nxychart-beta\n  x-axis ["a much longer first category", "ok", "B", "C", "D", "E"]\n  bar [1, 2, 3, 4, 5, 6]');
  assert.match(rootInit.svg, rotated, 'a root-level init key does not turn the chart horizontal');
  const rootFrontmatter = compileExplainerChart('---\nxyChart:\n  chartOrientation: horizontal\n---\nxychart-beta\n  x-axis ["a much longer first category", "ok", "B", "C", "D", "E"]\n  bar [1, 2, 3, 4, 5, 6]');
  assert.match(rootFrontmatter.svg, rotated, 'an xyChart key outside config does not turn the chart horizontal');
  const flowFrontmatter = compileExplainerChart('---\nxyChart: {chartOrientation: horizontal}\n---\nxychart-beta\n  x-axis ["a much longer first category", "ok", "B", "C", "D", "E"]\n  bar [1, 2, 3, 4, 5, 6]');
  assert.match(flowFrontmatter.svg, rotated, 'a flow xyChart key outside config does not turn the chart horizontal');
});

test('a data-backed label keeps literal backslashes and angle brackets when rewritten', async () => {
  const { compileExplainerChart, chartFromData } = await import('../archify/explainer/charts.mjs');
  const built = chartFromData(Buffer.from('name,value\n"C:\\new releases for Windows",1\n"<br/> tag in templates",2\n"ok",3\n"B",4\n"C",5\n"D",6\n'), 'a.csv', { kind: 'bar', x: 'name', y: ['value'] });
  assert.equal(built.error, undefined);
  const chart = compileExplainerChart(built.text);
  assert.equal(chart.error, undefined);
  assert.match(chart.svg, />C:\\new releases for Windows<\/text>/u, 'a literal backslash-n stays in one label');
  assert.match(chart.svg, />&lt;br\/&gt; tag in templates<\/text>/u, 'a literal br tag stays in one label');
});

test('a rewritten label keeps authored entities and line breaks', async () => {
  const { compileExplainerChart } = await import('../archify/explainer/charts.mjs');
  const money = compileExplainerChart('xychart-beta\n  x-axis ["A #36;5 fee that runs long", "ok", "B"]\n  bar [1, 2, 3]');
  assert.match(money.svg, />A \$5 fee that runs long</, 'the dollar sign survives');
  assert.doesNotMatch(money.svg, /ﬂ|°°|¶ß/u, 'no parse-time escape marker reaches the page');
  const br = compileExplainerChart('xychart-beta\n  x-axis ["First line<br/>second line", "ok", "B"]\n  bar [1, 2, 3]');
  assert.doesNotMatch(br.svg, /&lt;br/u, 'a break is not written out as text');
  assert.match(br.svg, />First line</);
  assert.match(br.svg, />second line</);
  const escape = compileExplainerChart('xychart-beta\n  x-axis ["St John\\nSecond line runs long", "ok", "B"]\n  bar [1, 2, 3]');
  assert.match(escape.svg, />St John</);
  assert.match(escape.svg, />Second line runs long</);
  assert.doesNotMatch(escape.svg, /\\n/u);
  const named = compileExplainerChart('xychart-beta\n  x-axis ["&copy; notice that runs long enough", "Tom &amp; Jerry meeting", "B"]\n  bar [1, 2, 3]');
  assert.match(named.svg, />© notice that runs long enough</, 'a named entity decodes');
  assert.match(named.svg, />Tom &amp; Jerry meeting</, 'an escaped ampersand stays escaped exactly once');
});

test('the delivered page carries every restored category label', t => {
  const { status, html } = finalize(t, 'xychart-beta\n  x-axis ["周一晨跑", "周二游泳", "周三下午的测验", "周四排练", "周五接力赛", "周六家长会"]\n  bar "改之前" [80, 90, 70, 60, 88, 40]');
  assert.equal(status, 0);
  for (const name of ['周一晨跑', '周二游泳', '周三下午的测验', '周四排练', '周五接力赛', '周六家长会']) assert.ok(html.includes(`>${name}</text>`), name);
  assert.match(html, /class="pele pele-xychart"/);
});

test('named chart series share a legend index and unnamed series stay inert', async () => {
  const { compileExplainerChart } = await import('../archify/explainer/charts.mjs');
  const named = compileExplainerChart('xychart-beta\n  x-axis ["A", "B"]\n  bar "throughput" [10, 20]\n  line "latency" [3, 8]').svg;
  assert.match(named, /data-id="throughput"[^>]*data-chart-series="0"/);
  assert.match(named, /data-id="latency"[^>]*data-chart-series="1"/);
  assert.match(named, /pele-legend-item" data-id="throughput"[^>]*data-chart-series="0" tabindex="0" role="button"/);
  assert.equal([...named.matchAll(/<(?:g|path)\b[^>]*data-chart-series="0"/g)].length, 2);
  assert.match(named, /svg:not\(:has\(\[data-chart-series\]:focus-visible\)\):has\(\[data-chart-series="1"\]:hover\) \[data-chart-series="1"\]/);
  assert.match(named, /svg:has\(\[data-chart-series="1"\]:focus-visible\) \[data-chart-series="1"\]/);
  assert.doesNotMatch(named, /data-chart-series="1"\]:is\(:hover,:focus-visible\)/);
  const unnamed = compileExplainerChart('xychart-beta\n  x-axis ["A", "B"]\n  bar [10, 20]').svg;
  assert.doesNotMatch(unnamed, /data-chart-series|tabindex/);
  const pie = compileExplainerChart('pie\n  "A & B" : 20\n  "字体" : 80').svg;
  assert.match(pie, /data-id="A &amp; B · 20 \(20%\)"[^>]*data-chart-series="0"/);
  assert.match(pie, /pele-legend-item" data-id="字体 · 80（80%）"[^>]*data-chart-series="1" tabindex="0" role="button"/);
  const many = compileExplainerChart(`pie\n${Array.from({ length: 13 }, (_, index) => `  "S${index}" : ${index + 1}`).join('\n')}`).svg;
  assert.equal([...many.matchAll(/<(?:g|path)\b[^>]*data-chart-series="12"/g)].length, 2);
  assert.match(many, /\[data-chart-series="12"\]:focus-visible/);
  assert.doesNotMatch(many, /data-chart-series="12"\]:is\(:hover,:focus-visible\)/);
  const radar = compileExplainerChart('radar-beta\n  axis a["A"], b["B"], c["C"]\n  curve one["One"]{1, 2, 3}\n  curve two["Two"]{3, 2, 1}\n  max 3\n  showLegend true').svg;
  assert.match(radar, /pele-curve" data-id="one"[^>]*data-chart-series="0"/);
  assert.doesNotMatch(radar, /pele-axis-label" data-id="a"[^>]*data-chart-series/);
  const sankey = compileExplainerChart('sankey-beta\nA,B,10\nB,C,10').svg;
  assert.doesNotMatch(sankey, /data-chart-series/);
  const restored = compileExplainerChart('xychart-beta\n  x-axis ["周一晨跑", "周二游泳", "周三下午的测验", "周四排练", "周五接力赛", "周六家长会"]\n  bar "改之前" [80, 90, 70, 60, 88, 40]').svg;
  assert.match(restored, /pele-series[^>]*data-id="改之前"[^>]*data-chart-series="0"/);
  assert.match(restored, /pele-legend-item" data-id="改之前"[^>]*data-chart-series="0" tabindex="0" role="button"/);
  for (const name of ['周一晨跑', '周二游泳', '周三下午的测验', '周四排练', '周五接力赛', '周六家长会']) assert.ok(restored.includes(`>${name}</text>`), name);
  const css = fs.readFileSync(new URL('../archify/explainer/reader.css', import.meta.url), 'utf8');
  const image = fs.readFileSync(new URL('../archify/explainer/image.css', import.meta.url), 'utf8');
  assert.match(css, /svg:has\(\[data-chart-series\]:is\(:hover,:focus-visible\)\) \[data-chart-series\]\{opacity:\.34\}/);
  assert.match(css, /svg:not\(:has\(\[data-chart-series\]:focus-visible\)\):has\(\[data-chart-series\]:hover\) \[data-chart-series\]:hover\{opacity:1\}/);
  assert.match(css, /svg:has\(\[data-chart-series\]:focus-visible\) \[data-chart-series\]:focus-visible\{opacity:1\}/);
  assert.doesNotMatch(css, /\[data-chart-series\]:is\(:hover,:focus-visible\)\{opacity:1\}/);
  assert.match(css, /@media print\{[\s\S]*\.chart \[data-chart-series\]\{opacity:1!important\}/);
  assert.match(css, /\.chart \.pele-curve\{pointer-events:stroke\}/);
  assert.match(css, /\.chart \.pele-slice-labels\{pointer-events:none\}/);
  assert.match(image, /\.chart \[data-chart-series\]\{opacity:1!important\}/);
});
