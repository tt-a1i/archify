import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { compileTimeline } from '../archify/renderers/timeline/render-timeline.mjs';
import { registerLocale, withScopedLocale } from '../archify/renderers/shared/i18n.mjs';
import { createScratchDirectory } from './helpers/scratch-directory.mjs';

const cli = fileURLToPath(new URL('../archify/bin/archify.mjs', import.meta.url));
const renderer = fileURLToPath(new URL('../archify/renderers/timeline/render-timeline.mjs', import.meta.url));
const hour = 60 * 60 * 1000;

function cardMarkup(svg, id) {
  const card = svg.match(new RegExp(`data-node-id="${id}"[^>]*>([\\s\\S]*?)</g>`));
  assert.ok(card, `Missing event card ${id}`);
  return card[1];
}

function visibleCardTime(svg, id) {
  return cardMarkup(svg, id).match(/<text [^>]*class="[^"]*tl-time"[^>]*>([^<]+)<\/text>/)?.[1];
}

function visibleTickLabels(svg) {
  return [...svg.matchAll(/<text\b[^>]*\btl-tick\b[^>]*>([^<]*)<\/text>/g)].map((match) => match[1]);
}

function visibleAxisCaption(svg) {
  return svg.match(/data-timeline-axis-caption[^>]*>([^<]*)<\/text>/)?.[1];
}

function fixture(timezone, first, last, width = 480) {
  return {
    schema_version: 1, diagram_type: 'timeline',
    meta: { title: 'Recorded local calendar boundaries', evidence: 'observed', timezone },
    layout: { width, breaks: 'none' },
    events: [
      { id: 'start', at: first, title: 'Start' },
      { id: 'end', at: last, title: 'End' },
    ],
  };
}

function showcaseFixture(timezone, first, last) {
  const document = fixture(timezone, first, last);
  delete document.layout.width;
  document.meta.quality_profile = 'showcase';
  return document;
}

function run(document) {
  const directory = createScratchDirectory(path.join(os.tmpdir(), 'archify-timeline-dst-'));
  const input = path.join(directory, 'input.timeline.json');
  const output = path.join(directory, 'output.html');
  const original = JSON.stringify(document);
  fs.writeFileSync(input, original);
  const command = (args) => {
    const result = spawnSync(process.execPath, args, {
      encoding: 'utf8', timeout: 15_000,
      env: { ...process.env, ARCHIFY_UPDATE_CHECK_DISABLED: '1' },
    });
    assert.equal(result.status, 0, `${result.error || ''}\n${result.stdout}\n${result.stderr}`);
    return result.stdout;
  };
  const report = JSON.parse(command([renderer, input, output, '--layout-json']));
  command([cli, 'render', 'timeline', input, output]);
  assert.equal(fs.readFileSync(input, 'utf8'), original, '时区刻度不能改写作者时间或布局要求');
  const svg = fs.readFileSync(output, 'utf8').match(/<svg\b[\s\S]*?<\/svg>/)[0];
  const labels = visibleTickLabels(svg);
  const times = report.ticks.map(({ t: instant }) => instant);
  assert.ok(times.every((instant, index) => Number.isFinite(instant) && (!index || instant > times[index - 1])),
    '每个刻度必须对应唯一、递增的真实时刻');
  const expectedEvents = document.events.map(({ at }) => Date.parse(at)).sort((a, b) => a - b);
  assert.deepEqual(report.events.map(({ t: instant }) => instant), expectedEvents, '事件的绝对时间不能随刻度修复移动');
  for (const tick of report.ticks) {
    const segment = report.segments.find(({ start, end }) => tick.t >= start && tick.t <= end);
    assert.ok(segment, '刻度只能落在真实时间段内');
    if (segment.start !== segment.end) {
      const expected = segment.x0 + (tick.t - segment.start) / (segment.end - segment.start) * (segment.x1 - segment.x0);
      assert.ok(Math.abs(tick.x - expected) <= 0.011, '刻度位置仍按实际流逝时间线性计算');
    }
  }
  return { report, svg, labels, command, input };
}

function compileWithWallClockReads(document) {
  const dateFormat = Intl.DateTimeFormat.prototype;
  const formatToParts = dateFormat.formatToParts;
  let reads = 0;
  dateFormat.formatToParts = function (date) {
    reads += 1;
    return formatToParts.call(this, date);
  };
  try {
    const timeline = compileTimeline(document, { qualityProfile: 'standard' });
    return { reads, timeline };
  } finally {
    dateFormat.formatToParts = formatToParts;
  }
}

for (const scenario of [
  {
    name: 'spring forward', first: '2026-03-07T00:00:00-05:00', last: '2026-03-10T00:00:00-04:00',
    expected: ['2026-03-07T00:00:00-05:00', '2026-03-08T00:00:00-05:00', '2026-03-09T00:00:00-04:00', '2026-03-10T00:00:00-04:00'],
    elapsed: [24, 23, 24],
  },
  {
    name: 'fall back', first: '2026-10-31T00:00:00-04:00', last: '2026-11-03T00:00:00-05:00',
    expected: ['2026-10-31T00:00:00-04:00', '2026-11-01T00:00:00-04:00', '2026-11-02T00:00:00-05:00', '2026-11-03T00:00:00-05:00'],
    elapsed: [24, 25, 24],
  },
]) {
  test(`timeline: daily local ticks survive ${scenario.name} without moving the time axis`, () => {
    const { report, labels, command, input } = run(fixture('America/New_York', scenario.first, scenario.last));
    assert.deepEqual(report.ticks.map(({ t: instant }) => instant), scenario.expected.map(Date.parse));
    assert.deepEqual(report.ticks.slice(1).map((tick, index) => (tick.t - report.ticks[index].t) / hour), scenario.elapsed);
    assert.ok(labels.length >= 2);
    assert.ok(labels.every((label) => label.endsWith('00:00')), labels.join(' | '));
    assert.equal(JSON.parse(command([cli, 'validate', 'timeline', input, '--quality', 'showcase', '--json'])).ok, true);
  });
}

for (const scenario of [
  {
    name: 'skips the nonexistent spring hour', timezone: 'America/New_York', width: 600,
    expected: ['2026-03-08T00:00:00-05:00', '2026-03-08T01:00:00-05:00', '2026-03-08T03:00:00-04:00', '2026-03-08T04:00:00-04:00', '2026-03-08T05:00:00-04:00'],
    labels: ['00:00', '01:00', '03:00', '04:00', '05:00'],
  },
  {
    name: 'retains both real occurrences of the repeated fall hour', timezone: 'America/New_York', width: 600,
    expected: ['2026-11-01T00:00:00-04:00', '2026-11-01T01:00:00-04:00', '2026-11-01T01:00:00-05:00', '2026-11-01T02:00:00-05:00', '2026-11-01T03:00:00-05:00'],
    labels: ['00:00', '01:00', '01:00', '02:00', '03:00'],
  },
  {
    name: 'aligns whole hours across the Lord Howe half-hour jump', timezone: 'Australia/Lord_Howe', width: 640,
    expected: ['2026-10-04T00:00:00+10:30', '2026-10-04T01:00:00+10:30', '2026-10-04T03:00:00+11:00', '2026-10-04T04:00:00+11:00', '2026-10-04T05:00:00+11:00'],
    labels: ['00:00', '01:00', '03:00', '04:00', '05:00'],
  },
]) {
  test(`timeline: hourly ticks ${scenario.name}`, () => {
    const { report, labels, svg } = run(fixture(scenario.timezone, scenario.expected[0], scenario.expected.at(-1), scenario.width));
    assert.deepEqual(report.ticks.map(({ t: instant }) => instant), scenario.expected.map(Date.parse));
    assert.deepEqual(labels, scenario.labels);
    if (scenario.name.includes('repeated')) {
      assert.match(svg, /data-node-id="start"[^>]*UTC-04:00/);
      assert.match(svg, /data-node-id="end"[^>]*UTC-05:00/);
    }
  });
}

test('timeline: a skipped civil date in Apia does not invent or duplicate an instant', () => {
  const expected = ['2011-12-28T00:00:00-10:00', '2011-12-29T00:00:00-10:00', '2011-12-31T00:00:00+14:00', '2012-01-01T00:00:00+14:00'];
  const { report, labels } = run(fixture('Pacific/Apia', expected[0], expected.at(-1)));
  assert.deepEqual(report.ticks.map(({ t: instant }) => instant), expected.map(Date.parse));
  assert.ok(labels.every((label) => !label.includes('12-30')), labels.join(' | '));
});

test('timeline: automatic Showcase distinguishes repeated wall-clock times on cards and ticks', () => {
  const document = showcaseFixture('America/New_York', '2026-11-01T00:45:00-04:00', '2026-11-01T02:20:00-05:00');
  const first = { id: 'first', at: '2026-11-01T01:15:00-04:00', title: 'First reconciliation fails' };
  const second = { id: 'retry', at: '2026-11-01T01:15:00-05:00', title: 'Retry reconciles the ledger' };
  document.events.splice(1, 0, first, second);

  const timeline = compileTimeline(document);
  const svg = timeline.renderSvg();
  const { events: placedEvents } = timeline.buildLayoutReport();
  const labels = visibleTickLabels(svg);
  const events = new Map(placedEvents.map(event => [event.id, event]));
  assert.equal(events.get('retry').t - events.get('first').t, hour);
  assert.ok(events.get('retry').x > events.get('first').x);
  assert.equal(visibleCardTime(svg, 'first'), '01:15 UTC-04:00');
  assert.equal(visibleCardTime(svg, 'retry'), '01:15 UTC-05:00');
  assert.ok(labels.includes('01:00 -04:00') && labels.includes('01:00 -05:00'), labels.join(' | '));
  assert.equal(visibleAxisCaption(svg), 'Time: America/New_York · 2026-11-01');
});

for (const [name, first, last, expected, date] of [
  ['after a season with a different offset', '2026-01-01T00:00:00-05:00', '2026-11-01T01:30:00-05:00', ['01-01 00:00', '11-01 01:30'], ''],
  ['entirely within the repeated hour', '2026-11-01T01:10:00-05:00', '2026-11-01T01:45:00-05:00', ['01:10', '01:45'], ' · 2026-11-01'],
]) {
  test(`timeline: Showcase dates carry offsets ${name}`, () => {
    const svg = compileTimeline(showcaseFixture('America/New_York', first, last)).renderSvg();
    assert.equal(visibleCardTime(svg, 'start'), `${expected[0]} UTC-05:00`);
    assert.equal(visibleCardTime(svg, 'end'), `${expected[1]} UTC-05:00`);
    const labels = visibleTickLabels(svg);
    assert.ok(labels.length > 0 && labels.every(label => / -0[45]:00$/.test(label)), labels.join(' | '));
    assert.equal(visibleAxisCaption(svg), `Time: America/New_York${date}`);
  });
}

test('timeline: Showcase Monrovia cards and ticks keep historical offset seconds', () => {
  const document = showcaseFixture('Africa/Monrovia', '1972-01-07T00:39:30Z', '1972-01-07T00:50:00Z');
  document.events.splice(1, 0, { id: 'before', at: '1972-01-07T00:44:29Z', title: 'Last instant before the change' });
  const svg = compileTimeline(document).renderSvg();
  assert.equal(visibleCardTime(svg, 'before'), '01-06 23:59:59 UTC-00:44:30');
  assert.equal(visibleCardTime(svg, 'end'), '01-07 00:50:00 UTC+00:00');
  const labels = visibleTickLabels(svg);
  assert.ok(labels.some(label => label.endsWith(' -00:44:30')), labels.join(' | '));
  assert.ok(labels.some(label => label.endsWith(' +00:00')), labels.join(' | '));

  const utcMinutes = showcaseFixture('Africa/Monrovia', '1972-01-07T00:44:00Z', '1972-01-07T00:50:00Z');
  assert.equal(visibleCardTime(compileTimeline(utcMinutes).renderSvg(), 'start'), '01-06 23:59:30 UTC-00:44:30');
});

for (const [timezone, instant, offset] of [['UTC', '09:00:00Z', ''], ['America/New_York', '14:00:00Z', ' UTC-05:00']]) {
  test(`timeline: automatic Showcase identifies the local year of recurring ${timezone} milestones`, () => {
    const document = showcaseFixture(timezone, `2025-11-14T${instant}`, `2026-11-14T${instant}`);
    const svg = compileTimeline(document).renderSvg();
    const labels = visibleTickLabels(svg);
    assert.equal(visibleCardTime(svg, 'start'), `2025-11-14 09:00${offset}`);
    assert.equal(visibleCardTime(svg, 'end'), `2026-11-14 09:00${offset}`);
    for (const year of ['2025', '2026']) {
      assert.ok(labels.some(label => label.startsWith(`${year}-`)), labels.join(' | '));
    }
  });
}

test('timeline: equal endpoint offsets do not hide the daylight-saving season inside a long segment', () => {
  const timezone = 'America/New_York';
  const document = showcaseFixture(timezone, '2026-01-01T00:00:00-05:00', '2026-12-31T00:00:00-05:00');
  const { report, svg } = run(document);
  const local = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  assert.ok(report.ticks.length > 2);
  assert.ok(report.ticks.every(({ t: instant }) => local.format(instant) === '00:00'));
  assert.deepEqual(new Set(report.ticks.map(({ t: instant }) => new Date(instant).getUTCHours())), new Set([4, 5]),
    '冬夏两个偏移都必须参与真实刻度生成');
  assert.equal(visibleAxisCaption(svg), 'Time: America/New_York');
  assert.equal(visibleCardTime(svg, 'start'), '01-01 00:00 UTC-05:00');
  assert.equal(visibleCardTime(svg, 'end'), '12-31 00:00 UTC-05:00');
});

test('timeline: long Showcase times clear change badges and source evidence alone leaves card width intact', () => {
  const document = showcaseFixture('America/New_York', '2025-11-02T01:15:20.147-04:00', '2026-11-01T01:15:20.147-05:00');
  document.events[1].change = 'modified';
  document.events.splice(1, 0,
    { id: 'sourced', at: '2026-02-15T01:15:20.147-05:00', title: 'Check' },
    { id: 'changed', at: '2026-05-15T01:15:20.147-04:00', title: 'Check', change: 'added' });
  const source = [{ path: 'trace.log' }];
  const timeline = compileTimeline(document, { sourceEvidence: { nodes: { sourced: source, end: source } } });
  const svg = timeline.renderSvg();
  const cards = new Map(timeline.buildLayoutReport().events.map(card => [card.id, card]));
  const withoutEvidence = compileTimeline(document).buildLayoutReport().events;
  assert.equal(cards.get('sourced').width, withoutEvidence.find(card => card.id === 'sourced').width);
  assert.doesNotMatch(cardMarkup(svg, 'sourced'), /data-change-badge/);
  const expectations = [
    ['start', '2025-11-02 01:15:20.147 UTC-04:00'],
    ['sourced', '2026-02-15 01:15:20.147 UTC-05:00'],
    ['changed', '2026-05-15 01:15:20.147 UTC-04:00'],
    ['end', '2026-11-01 01:15:20.147 UTC-05:00'],
  ];
  for (const [id, label] of expectations) {
    assert.equal(visibleCardTime(svg, id), label);
    const card = cards.get(id);
    const markup = cardMarkup(svg, id);
    const [, x, fontSize] = markup.match(/<text x="([^"]+)"[^>]*tl-time" font-size="([^"]+)"/);
    // The bundled JetBrains Mono face advances 0.6em per timestamp character.
    const timeRight = Number(x) + label.length * Number(fontSize) * 0.6;
    assert.ok(card.left + card.width - timeRight >= 10, `${id}: timestamp exceeds its card space`);
    if (id === 'changed' || id === 'end') {
      const [, badgeLeft] = markup.match(/data-change-badge="[^"]+"[^>]*><rect x="([^"]+)"/);
      assert.ok(Number(badgeLeft) - timeRight >= 2, `${id}: timestamp runs into its change badge`);
    }
  }
});

test('timeline: standard and fixed-width Showcase preserve timestamps, captions and card geometry', () => {
  const document = showcaseFixture('America/New_York', '2025-11-02T01:15:20.147-04:00', '2026-11-01T01:15:20.147-05:00');
  const fixed = { ...document, layout: { ...document.layout, width: 960 } };
  const standardCompiled = compileTimeline(document, { qualityProfile: 'standard' });
  const fixedCompiled = compileTimeline(fixed);
  for (const timeline of [standardCompiled, fixedCompiled]) {
    const svg = timeline.renderSvg();
    assert.equal(visibleCardTime(svg, 'start'), '11-02 01:15:20.147');
    assert.equal(visibleCardTime(svg, 'end'), '11-01 01:15:20.147');
    assert.equal(visibleAxisCaption(svg), 'Time: America/New_York (UTC-04:00)');
  }
  const standardReport = standardCompiled.buildLayoutReport();
  const fixedReport = fixedCompiled.buildLayoutReport();
  assert.deepEqual(fixedReport.viewBox, standardReport.viewBox);
  assert.deepEqual(
    fixedReport.events.map(({ id, x, width }) => ({ id, x, width })),
    standardReport.events.map(({ id, x, width }) => ({ id, x, width })),
  );

  // Fixed-width Monrovia timelines keep their minute-rounded caption width, while automatic Showcase shows exact local seconds.
  const monroviaFixed = fixture('Africa/Monrovia', '1972-01-06T12:00:00Z', '1972-01-06T13:00:00Z', 480);
  monroviaFixed.meta.quality_profile = 'showcase';
  monroviaFixed.meta.locale = 'zh-CN';
  monroviaFixed.meta.translations = { 'timeline.axis': '一'.repeat(17) };
  assert.doesNotThrow(() => withScopedLocale('zh-CN', () => {
    registerLocale('zh-CN', monroviaFixed.meta.translations);
    compileTimeline(monroviaFixed).renderSvg();
  }));
  const monroviaSingleDay = showcaseFixture('Africa/Monrovia', '1972-01-06T12:00:00Z', '1972-01-06T13:00:00Z');
  const monroviaSvg = compileTimeline(monroviaSingleDay).renderSvg();
  assert.equal(visibleCardTime(monroviaSvg, 'start'), '11:15:30');
  assert.match(visibleAxisCaption(monroviaSvg), /UTC-00:44:30/u);

  // Brief mid-decade DST seasons (Seoul 1987-1988) and 23-hour date-line rollbacks (Kwajalein 1969-09-30) keep offsets unambiguous.
  const seoulSvg = compileTimeline(showcaseFixture('Asia/Seoul', '1983-01-01T00:00:00Z', '1994-01-01T00:00:00Z')).renderSvg();
  assert.equal(visibleAxisCaption(seoulSvg), 'Time: Asia/Seoul');
  assert.equal(visibleCardTime(seoulSvg, 'start'), '1983-01-01 09:00 UTC+09:00');
  const seoulOlympicsSvg = compileTimeline(showcaseFixture('Asia/Seoul', '1986-11-01T00:00:00Z', '1988-11-01T00:00:00Z')).renderSvg();
  assert.equal(visibleAxisCaption(seoulOlympicsSvg), 'Time: Asia/Seoul');
  assert.match(seoulOlympicsSvg, /\+10:00</u);

  const kwajalein = showcaseFixture('Pacific/Kwajalein', '1969-10-01T00:00:00Z', '1969-10-01T01:00:00Z');
  const kwajaleinSvg = compileTimeline(kwajalein).renderSvg();
  assert.equal(visibleCardTime(kwajaleinSvg, 'start'), '12:00 UTC-12:00');
  assert.equal(visibleCardTime(kwajaleinSvg, 'end'), '13:00 UTC-12:00');
});

test('timeline: a 500-year fixed-width header overflow fails before the offset scan', () => {
  const document = fixture('America/New_York', '1500-01-01T00:00:00Z', '2000-01-01T00:00:00Z');
  document.meta.locale = 'zh-TW';
  document.meta.translations = { 'timeline.axis': '事件發生與服務恢復時間'.repeat(4) };
  const template = fs.readFileSync(new URL('../archify/assets/template.html', import.meta.url), 'utf8');
  withScopedLocale(document.meta.locale, () => {
    registerLocale(document.meta.locale, document.meta.translations);
    const dateFormat = Intl.DateTimeFormat.prototype;
    const formatToParts = dateFormat.formatToParts;
    let wallClockReads = 0;
    dateFormat.formatToParts = function (date) {
      wallClockReads += 1;
      assert.ok(wallClockReads < 10, 'the header should be validated before scanning for tick offsets');
      return formatToParts.call(this, date);
    };
    try {
      assert.throws(() => compileTimeline(document, { template, qualityProfile: 'showcase' }),
        error => error.archifyDiagnostics?.some(diagnostic => diagnostic.code === 'timeline/header-overflow'));
    } finally {
      dateFormat.formatToParts = formatToParts;
    }
  });
});

test('timeline: long UTC ranges skip the daily offset scan and keep their rendered ticks', () => {
  // Issue #2202: 500-year calendar-date chronology, implicitly rendered in UTC.
  const archive = {
    schema_version: 1, diagram_type: 'timeline',
    meta: { title: 'A 500-year history', evidence: 'illustrative' },
    events: [
      { id: 'start', at: '1526-01-01', title: 'Archive starts' },
      { id: 'end', at: '2026-01-01', title: 'Archive ends' },
    ],
    layout: { breaks: 'none', width: 960 },
  };
  // Offset-bearing events can also name UTC explicitly.
  const explicitUtc = fixture('UTC', '1900-01-01T00:00:00Z', '2000-01-01T00:00:00Z', 960);
  for (const document of [archive, explicitUtc]) {
    const { reads: wallClockReads, timeline } = compileWithWallClockReads(document);
    // UTC offsets never change: compile reads the wall clock a handful of times, never once per day (~182,600 before #2202).
    assert.ok(wallClockReads <= 10, `${document.events[0].at}: expected no per-day scan, got ${wallClockReads} wall-clock reads`);

    const report = timeline.buildLayoutReport();
    const ticks = report.ticks.map(({ t }) => t);
    const interval = ticks[1] - ticks[0];
    const start = Date.parse(document.events[0].at);
    const end = Date.parse(document.events[1].at);
    const expected = [];
    for (let t = Math.ceil(start / interval) * interval; t <= end; t += interval) expected.push(t);
    assert.deepEqual(ticks, expected, 'UTC ticks must stay on the whole-interval grid');
    assert.deepEqual(report.events.map(({ t }) => t), [start, end]);

    const svg = timeline.renderSvg();
    const labels = [...svg.matchAll(/<text\b[^>]*\btl-tick\b[^>]*>([^<]*)<\/text>/g)].map((match) => match[1]);
    if (document === archive) {
      assert.deepEqual(labels, [
        '1526-01-07', '1572-05-04', '1618-09-06', '1665-01-01', '1711-04-30', '1757-08-25',
        '1803-12-22', '1850-04-18', '1896-08-13', '1942-12-10', '1989-04-06',
      ]);
    } else {
      assert.ok(labels.length > 0);
    }
  }
});

test('timeline: fixed-offset non-UTC zones keep the single-offset general path', () => {
  // A stray 0 offset for non-UTC zones would drop the offsets.size === 1 shortcut and add a
  // whole zero-offset candidate grid (Asia/Kolkata 2020-2026: 2,825 instead of 2,198 reads).
  const document = fixture('Asia/Kolkata', '2020-01-01T00:00:00+05:30', '2026-01-01T00:00:00+05:30');
  const { reads, timeline } = compileWithWallClockReads(document);
  assert.ok(reads < 2500, `Asia/Kolkata: expected the single-offset path, got ${reads} wall-clock reads`);

  const ticks = timeline.buildLayoutReport().ticks.map(({ t }) => t);
  const interval = ticks[1] - ticks[0];
  const offset = 5.5 * hour;
  const start = Date.parse(document.events[0].at);
  const end = Date.parse(document.events[1].at);
  const expected = [];
  for (let t = Math.ceil((start + offset) / interval) * interval - offset; t <= end; t += interval) expected.push(t);
  assert.deepEqual(ticks, expected, 'Kolkata ticks must stay on its single +05:30 wall-clock grid');
  assert.match(timeline.renderSvg(), /<svg\b/);
});

test('timeline: a short segment keeps its start tick and automatic breaks retain real local dates', () => {
  const single = fixture('America/New_York', '2026-11-01T01:30:00-05:00', '2026-11-01T01:30:00-05:00');
  const short = run(single).report;
  assert.deepEqual(short.ticks.map(({ t: instant }) => instant), [Date.parse(single.events[0].at)]);
  const document = fixture('America/New_York', '2026-03-06T00:00:00-05:00', '2026-05-12T00:00:00-04:00', 960);
  document.layout.breaks = 'auto';
  document.events = [
    '2026-03-06T00:00:00-05:00', '2026-03-07T00:00:00-05:00', '2026-03-09T00:00:00-04:00',
    '2026-03-12T00:00:00-04:00', '2026-05-11T00:00:00-04:00', '2026-05-12T00:00:00-04:00',
  ].map((at, index) => ({ id: `event_${index}`, at, title: `Event ${index}` }));
  const { report } = run(document);
  assert.ok(report.breaks.length > 0);
  const clock = new Intl.DateTimeFormat('en-GB', { timeZone: document.meta.timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  assert.ok(report.ticks.every(({ t: instant }) => clock.format(instant) === '00:00'), '压缩段内仍使用真实的当地午夜');
});
