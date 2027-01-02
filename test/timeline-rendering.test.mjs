import { runRendererInProcess } from './helpers/renderer.mjs';
import { axisShowcase, failedDiagnostic, suggestedAxisWidth } from './helpers/showcase-validation.mjs';
import { test } from 'node:test';
import { createScratchDirectory } from './helpers/scratch-directory.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileTimeline } from '../archify/renderers/timeline/render-timeline.mjs';
import { applyRepairChanges } from '../archify/renderers/shared/reference-repair.mjs';
import { checkRenderOutputHtml } from '../archify/scripts/check-render-output.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.resolve(__dirname, '..', 'archify');
const renderer = path.join(skillRoot, 'renderers', 'timeline', 'render-timeline.mjs');
const small = JSON.parse(fs.readFileSync(path.join(skillRoot, 'examples', 'payment-incident.timeline.json'), 'utf8'));
const large = JSON.parse(fs.readFileSync(path.join(skillRoot, 'examples', 'archify-dev-activity.timeline.json'), 'utf8'));
const clone = (value) => JSON.parse(JSON.stringify(value));

test('timeline: Chinese titles keep the final word and the version before a comma together', () => {
  function titleLines(title) {
    const svg = compileTimeline({
      meta: { title: 'Releases', evidence: 'illustrative' },
      events: [{ id: 'release', title, at: '2026-01-01' }],
    }).renderSvg();
    const text = svg.match(/<text data-node-label=""[^>]*>(.*?)<\/text>/)[1];
    return [...text.matchAll(/<tspan [^>]*>(.*?)<\/tspan>/g)].map(match => match[1]);
  }
  const title = '禁用设备后拒收旧会话消息';
  const message = titleLines(title);
  assert.equal(message.join(''), title);
  assert.equal(message.length, 2);
  assert.ok(message[1].endsWith('消息'));
  assert.deepEqual(titleLines('合并 API v3.0.0，移除外部控制'), ['合并 API v3.0.0，', '移除外部控制']);
});

test('timeline: verifies a single-edit lane and an omitted lane with one declaration', async t => {
  const draft = clone(small);
  const validate = axisShowcase(t, 'timeline', renderer, compileTimeline);
  for (const lane of ['relese', undefined]) {
    if (lane === undefined) {
      draft.lanes = draft.lanes.slice(0, 1);
      draft.events = draft.events.slice(0, 2);
      draft.events[1].lane = 'release';
      delete draft.events[0].lane;
    } else draft.events[0].lane = lane;
    const diagnostic = failedDiagnostic(validate(draft), 'timeline/unknown-lane');
    assert.equal(diagnostic.subject.path, '/events/0/lane');
    assert.deepEqual(diagnostic.evidence.candidates, ['release']);
    assert.equal(diagnostic.evidence.verifiedLaneId, 'release');
    assert.match(diagnostic.supportedFixes[0], /^If event "deploy" belongs to lane "release" in the source timeline, /);
    const repair = diagnostic.evidence.verifiedRepair;
    assert.equal(repair.kind, 'source-confirmed-reference');
    assert.deepEqual(repair.changes, [{ op: lane === undefined ? 'add' : 'replace', path: '/events/0/lane', value: 'release' }]);
    assert.equal(draft.events[0].lane, lane);
    applyRepairChanges(draft, repair.changes);
    const rendered = await run(draft);
    assert.equal(rendered.status, 0, rendered.stderr);
    const html = fs.readFileSync(rendered.output, 'utf8');
    assert.equal(checkRenderOutputHtml(html).ok, true);
    assert.match(html, /data-legend=""/);
  }
});

test('timeline: ties, duplicate lane declarations, and a second error withhold a verified edit', () => {
  const template = fs.readFileSync(path.join(skillRoot, 'assets/template.html'), 'utf8');
  for (const [extra, invalidDate, candidates] of [
    [{ id: 'releses', label: 'Alternate' }, false, ['release', 'releses']],
    [{ id: 'release', label: 'Duplicate' }, false, []],
    [undefined, true, ['release']],
  ]) {
    const draft = clone(small);
    draft.events[0].lane = 'relese';
    if (extra) draft.lanes.push(extra);
    if (invalidDate) draft.events[1].at = '2026-02-30T10:05:00+08:00';
    assert.throws(() => compileTimeline(draft, { template }), error => {
      const diagnostic = error.archifyDiagnostics.find(item => item.code === 'timeline/unknown-lane');
      assert.deepEqual(diagnostic.evidence.candidates, candidates);
      assert.equal(diagnostic.evidence.verifiedLaneId, undefined);
      assert.equal(diagnostic.evidence.verifiedRepair, undefined);
      assert.doesNotMatch(diagnostic.supportedFixes.join(' '), /set \/events\/0\/lane/);
      return true;
    });
  }
});

test('timeline: a localized header needs a verified readable canvas width', async t => {
  const validate = axisShowcase(t, 'timeline', renderer, compileTimeline);
  const draft = clone(small);
  const key = 'timeline.axis';
  const label = '事件發生與服務恢復時間';
  draft.layout = { width: 480 };
  draft.meta.locale = 'zh-TW';
  draft.meta.translations = { [key]: label.repeat(2), 'timeline.evidence.illustrative': '示意' };
  assert.equal(validate(draft).ok, true, '22-char Chinese axis caption fits the rendered 480px timeline canvas');

  draft.meta.translations[key] = label.repeat(4);
  draft.meta.translations['timeline.compressed'] = '无效占位符 {bad}';

  const code = 'timeline/header-overflow';
  const issue = failedDiagnostic(validate(draft), code);
  assert.equal(issue.subject.path, `/meta/translations/${key}`);
  const { minimumRenderedRightPx, headerRightPx, canvasWidthPx, requiredCanvasWidthPx, candidateAxisWidthPx, verifiedRepair } = issue.evidence;
  assert.ok(minimumRenderedRightPx > canvasWidthPx);
  assert.ok(headerRightPx >= minimumRenderedRightPx);
  assert.equal(requiredCanvasWidthPx - headerRightPx, 28);
  assert.ok(candidateAxisWidthPx > 480);
  assert.equal(verifiedRepair?.kind, 'optional-layout-width');
  assert.deepEqual(verifiedRepair.changes, [{ op: 'replace', path: '/layout/width', value: candidateAxisWidthPx }]);
  assert.equal(suggestedAxisWidth(issue), candidateAxisWidthPx);
  assert.equal(validate(draft, 'standard').ok, true);

  const rejectedAxisOverride = clone(draft);
  rejectedAxisOverride.meta.translations = {
    'timeline.axis': `${label.repeat(6)} {bad}`,
    'timeline.evidence.illustrative': label.repeat(4),
  };
  assert.equal(
    failedDiagnostic(validate(rejectedAxisOverride), code).subject.path,
    '/meta/translations/timeline.evidence.illustrative',
    'rejected placeholder overrides must not be blamed for header overflow',
  );

  const extreme = clone(draft);
  extreme.meta.translations[key] = label.repeat(22);
  const tooWide = failedDiagnostic(validate(extreme), code);
  assert.equal(tooWide.subject.path, issue.subject.path);
  assert.equal(tooWide.evidence.verifiedRepair, undefined);
  assert.deepEqual(tooWide.supportedFixes, [`Shorten /meta/translations/${key} while preserving its meaning.`]);

  applyRepairChanges(draft, verifiedRepair.changes);
  assert.equal(validate(draft).ok, true);
  const rendered = await run(draft);
  assert.equal(rendered.status, 0, rendered.stderr);
  const html = fs.readFileSync(rendered.output, 'utf8');
  assert.match(html, /data-legend=""/);
  assert.ok(html.includes(label.repeat(4)));
  assert.ok(Number(html.match(/<svg viewBox="0 0 (\d+) /)[1]) >= requiredCanvasWidthPx);
  assert.equal(checkRenderOutputHtml(html).ok, true);
});

async function run(diagram, extra = []) {
  const directory = createScratchDirectory(path.join(os.tmpdir(), 'archify-timeline-'));
  const input = path.join(directory, 'candidate.timeline.json');
  const output = path.join(directory, 'candidate.html');
  fs.writeFileSync(input, JSON.stringify(diagram));
  return { ...await runRendererInProcess([renderer, input, output, ...extra], { cwd: directory }), output };
}
async function layoutOf(diagram) {
  const result = await run(diagram, ['--layout-json']);
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}
const overlap = (a, b) => a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height;

test('timeline: subsecond events retain their time in cards and accessible context', async () => {
  const diagram = clone(small);
  diagram.meta.timezone = 'Asia/Kolkata';
  diagram.events = [
    { id: 'sent', title: 'Request sent', at: '2026-10-01T10:00:00.007Z', lane: 'release' },
    { id: 'reply', title: 'Reply received', at: '2026-10-01T15:30:00.900+05:30', lane: 'release' },
    { id: 'done', title: 'Finished', at: '2026-10-01T10:00:01Z', lane: 'release' },
  ];
  const result = await run(diagram);
  assert.equal(result.status, 0, result.stderr);
  const html = fs.readFileSync(result.output, 'utf8');
  for (const [id, time] of [['sent', '15:30:00.007'], ['reply', '15:30:00.900'], ['done', '15:30:01']]) {
    const node = html.match(new RegExp(`<g [^>]*data-node-id="${id}"[^>]*>[\\s\\S]*?</g>`))?.[0];
    assert.ok(node, id);
    assert.ok(node.includes(`UTC+05:30`), node);
    assert.ok(node.includes(`10-01 ${time} UTC+05:30`), node);
    assert.ok(node.includes(`>${time}</text>`), node);
  }
  const axisLabels = [...html.matchAll(/<text [^>]*class="[^"]*\btl-tick\b[^"]*"[^>]*>([^<]*)<\/text>/g)].map(([, label]) => label);
  assert.ok(axisLabels.includes('15:30:00.007'), axisLabels.join(', '));
  const report = await layoutOf(diagram);
  assert.equal(report.events[1].t - report.events[0].t, 893);
  assert.ok(report.events[1].x > report.events[0].x);
  for (const card of report.events) for (const other of report.events) {
    if (card.id < other.id) assert.ok(!overlap(card, other), `${card.id} overlaps ${other.id}`);
  }
});

test('timeline: both examples render and pass the showcase artifact checks', async () => {
  for (const diagram of [small, large]) {
    const result = await run(diagram);
    assert.equal(result.status, 0, result.stderr);
    const receipt = checkRenderOutputHtml(fs.readFileSync(result.output, 'utf8'));
    assert.equal(receipt.ok, true, JSON.stringify(receipt.checks.filter((entry) => !entry.ok)));
    assert.equal(receipt.composition.summary.errors, 0);
  }
});

test('timeline: duplicate lane IDs fail before visual and accessible ownership diverge', async () => {
  const diagram = clone(small);
  diagram.lanes.push({ ...diagram.lanes[0], label: 'Conflicting lane' });
  const result = await run(diagram);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /timeline\/duplicate-lane-id/);
  assert.match(result.stderr, /Give every lane a unique id/);
  assert.equal(fs.existsSync(result.output), false);
});

test('timeline: position is linear in time on one shared axis across lanes', async () => {
  const report = await layoutOf(small);
  assert.equal(report.breaks.length, 0);
  const [a, b, c] = report.events;
  // 10:00, 10:05, 10:10 in different lanes: equal time steps are equal x steps.
  assert.ok(Math.abs((b.x - a.x) - (c.x - b.x)) < 0.02);
  assert.notEqual(a.lane, b.lane);
  // Every tick sits at its own timestamp on the same scale.
  for (const tick of report.ticks) {
    assert.ok(Math.abs(tick.x - (a.x + (tick.t - a.t) * report.scalePxPerMinute / 60000)) < 0.05);
  }
});

test('timeline: events are drawn in chronological order whatever the authored order', async () => {
  const diagram = clone(small);
  diagram.events.reverse();
  const report = await layoutOf(diagram);
  const times = report.events.map((event) => event.t);
  assert.deepEqual(times, [...times].sort((x, y) => x - y));
  assert.ok(report.events.every((event, index, all) => !index || event.x >= all[index - 1].x));
});

test('timeline: historical years retain the actual display-zone UTC offset', async () => {
  for (const year of ['0000', '0001', '0099', '0100', '2026']) {
    const diagram = clone(small);
    diagram.meta.timezone = 'UTC';
    diagram.events = [{ id: 'event', at: `${year}-01-01T00:00:00Z`, title: 'Historical event', lane: diagram.lanes[0].id }];
    const result = await run(diagram);
    assert.equal(result.status, 0, result.stderr);
    const html = fs.readFileSync(result.output, 'utf8');
    assert.match(html, /UTC\+00:00/);
    assert.doesNotMatch(html, /UTC\+\d{3,}:/);
  }
});

test('timeline: offsets are honoured, so the same instant in two offsets aligns', async () => {
  const diagram = clone(small);
  diagram.events.push({ id: 'same_instant', at: '2026-10-01T07:35:00+05:30', title: 'Same instant as the alert', lane: 'release' });
  const report = await layoutOf(diagram);
  const alert = report.events.find((event) => event.id === 'alert');
  const same = report.events.find((event) => event.id === 'same_instant');
  assert.equal(same.t, alert.t);
  assert.equal(same.x, alert.x);
});

test('timeline: long quiet periods become disclosed breaks, proportional inside each segment', async () => {
  const report = await layoutOf(large);
  assert.ok(report.breaks.length >= 1);
  for (const gap of report.breaks) assert.ok(gap.x1 - gap.x0 >= 56);
  const result = await run(large);
  const svg = fs.readFileSync(result.output, 'utf8').match(/<svg\b[\s\S]*?<\/svg>/)[0];
  assert.equal((svg.match(/data-timeline-break=""/g) || []).length, report.breaks.length);
  assert.match(svg, /quiet period\(s\) compressed/);
  assert.match(svg, /data-timeline-evidence="observed"/);
  // Without breaks the axis is one proportional segment.
  const flat = clone(large);
  flat.layout = { breaks: 'none' };
  assert.equal((await layoutOf(flat)).breaks.length, 0);
});

test('timeline: sub-second quiet periods disclose milliseconds instead of "0 s"', async () => {
  const diagram = {
    schema_version: 1,
    diagram_type: 'timeline',
    meta: { title: 'Sub-second quiet period', evidence: 'observed' },
    events: [
      { id: 'a', at: '2026-01-01T00:00:00.000Z', title: 'A' },
      { id: 'b', at: '2026-01-01T00:00:00.001Z', title: 'B' },
      { id: 'c', at: '2026-01-01T00:00:00.002Z', title: 'C' },
      { id: 'd', at: '2026-01-01T00:00:00.003Z', title: 'D' },
      { id: 'e', at: '2026-01-01T00:00:00.400Z', title: 'E' },
    ],
  };
  const report = await layoutOf(diagram);
  assert.equal(report.breaks.length, 1);
  assert.equal(report.breaks[0].length, 397);
  const rendered = await run(diagram);
  assert.equal(rendered.status, 0, rendered.stderr);
  const html = fs.readFileSync(rendered.output, 'utf8');
  assert.match(html, /data-break-ms="397"/);
  assert.match(html, /≈ 397 ms/);
  assert.match(html, /aria-label="[^"]*397 ms without events omitted"/);

  // Preserve the exact sub-second / second / minute formatting boundary.
  for (const [lastAt, expectedChip, expectedAccessible] of [
    ['2026-01-01T00:00:01.002Z', '≈ 999 ms', '999 ms without events omitted'],
    ['2026-01-01T00:00:01.003Z', '≈ 1 s', '1 s without events omitted'],
    ['2026-01-01T00:01:30.003Z', '≈ 1 min 30 s', '1 min 30 s without events omitted'],
  ]) {
    const sample = clone(diagram);
    sample.events[4].at = lastAt;
    const svg = compileTimeline(sample, { qualityProfile: 'standard' }).renderSvg();
    assert.ok(svg.includes(expectedChip), `${lastAt} -> ${expectedChip}`);
    assert.ok(svg.includes(expectedAccessible), `${lastAt} -> ${expectedAccessible}`);
  }
});

test('timeline: a clustered axis can shrink its only linear interval without separating coincident events', async () => {
  const diagram = clone(small);
  diagram.meta.timezone = 'UTC';
  diagram.events = ['2026-01-01', '2026-02-05', '2026-02-06'].flatMap((day, index) =>
    diagram.lanes.slice(0, 2).map(({ id: lane }) => ({
      id: `${lane}-${index}`, title: `${lane} milestone`, lane, at: `${day}T12:00:00Z`, kind: index ? 'change' : 'action',
    })));
  const original = compileTimeline(diagram, { qualityProfile: 'standard' }).buildLayoutReport();
  const fixed = compileTimeline({ ...diagram, layout: { width: 960 } }).buildLayoutReport();
  assert.deepEqual(fixed, original);
  const compiled = compileTimeline(diagram);
  const report = compiled.buildLayoutReport();
  assert.ok(report.viewBox[0] < original.viewBox[0]);
  assert.equal(report.viewBox[1], original.viewBox[1]);
  assert.equal(report.breaks.length, 1);
  assert.equal(report.breaks[0].length, 35 * 86400000);
  const anchors = ({ events }) => events.map(({ id, t, lane }) => [id, t, lane]);
  assert.deepEqual(anchors(report), anchors(original));
  assert.equal(new Set(report.events.map(event => event.x)).size, 3);
  for (const [i, event] of report.events.entries()) {
    assert.ok(!report.events.slice(i + 1).some(other => overlap(event, other)));
  }
  const linear = report.segments.find(segment => segment.end > segment.start);
  assert.ok(linear.x1 - linear.x0 < report.viewBox[0] / 2);
  for (const { t, x } of [...report.ticks, ...report.events].filter(point => point.t >= linear.start)) {
    const fraction = (t - linear.start) / (linear.end - linear.start);
    assert.ok(Math.abs(x - (linear.x0 + fraction * (linear.x1 - linear.x0))) < 0.02);
  }
  const svg = compiled.renderSvg();
  assert.match(svg, /≈ 35 d/);
  assert.match(svg, /quiet period\(s\) compressed/);
  assert.match(svg, /data-legend=/);
  const checked = checkRenderOutputHtml(svg);
  assert.ok(checked.ok && checked.composition.metrics.minProjectedNodeTextPx >= 6);
  const unbroken = compileTimeline({ ...diagram, layout: { breaks: 'none' } }).buildLayoutReport();
  assert.equal(unbroken.breaks.length, 0);
  assert.equal(unbroken.viewBox[0], original.viewBox[0]);
  const stacked = { ...diagram, lanes: diagram.lanes.slice(0, 1),
    events: diagram.events.map(event => ({ ...event, lane: diagram.lanes[0].id })) };
  const dense = compileTimeline(stacked).buildLayoutReport();
  assert.ok(dense.events.some(event => event.row > 0));
  assert.deepEqual(dense, compileTimeline({ ...stacked, layout: { width: 960 } }).buildLayoutReport());
  diagram.meta.locale = 'en';
  diagram.meta.translations = { 'timeline.axis': 'Observed release and monitoring milestones across all services' };
  assert.deepEqual((await layoutOf(diagram)).viewBox, original.viewBox, 'leave space for a long localized header');
});

test('timeline: simultaneous and close events stack instead of overprinting', async () => {
  const diagram = clone(small);
  diagram.events.push(
    { id: 'page_1', at: '2026-10-01T10:05:00+08:00', title: 'Page primary on-call', lane: 'monitoring' },
    { id: 'page_2', at: '2026-10-01T10:05:20+08:00', title: 'Page secondary on-call', lane: 'monitoring' },
  );
  const report = await layoutOf(diagram);
  const cards = report.events;
  for (const card of cards) for (const other of cards) if (card.id < other.id) assert.ok(!overlap(card, other), `${card.id} overlaps ${other.id}`);
  assert.equal(report.events.find((event) => event.id === 'page_1').x, report.events.find((event) => event.id === 'alert').x);
});

async function failure(mutate) {
  const diagram = clone(small);
  mutate(diagram);
  const result = await run(diagram);
  assert.notEqual(result.status, 0, 'renderer accepted invalid input');
  return result.stderr;
}

test('timeline: ambiguous or invalid time input is refused', async () => {
  assert.match(await failure((d) => { d.events[0].at = '2026-10-01T10:00:00'; }), /\/events\/0\/at/);
  assert.match(await failure((d) => { d.events[0].at = '2026-02-30T25:00:00Z'; }), /timeline\/invalid-timestamp/);
  assert.match(await failure((d) => { d.meta.timezone = 'Mars/Olympus'; }), /timeline\/invalid-timezone/);
  assert.match(await failure((d) => { d.events[0].lane = 'billing'; }), /timeline\/unknown-lane/);
  assert.match(await failure((d) => { delete d.meta.evidence; }), /evidence/);
});

test('timeline: invalid calendar dates are rejected before Date.parse can normalize them', async () => {
  for (const at of ['2026-02-30T10:00:00Z', '2025-02-29T10:00:00+05:30', '2100-02-29T10:00:00Z', '2026-04-31T10:00:00-04:00']) {
    assert.match(await failure((diagram) => { diagram.events[0].at = at; }), /timeline\/invalid-timestamp/);
  }
  for (const at of ['2024-02-29T10:00:00+05:30', '2000-02-29T10:00:00Z']) {
    const diagram = clone(small);
    diagram.events[0].at = at;
    const event = (await layoutOf(diagram)).events.find((entry) => entry.id === diagram.events[0].id);
    assert.equal(event.t, Date.parse(at));
  }
});

function crowdedBreaksDiagram() {
  const diagram = clone(small);
  diagram.layout = { width: 480, breaks: 'auto' };
  const start = Date.parse('2026-01-01T00:00:00Z');
  // Nine short bursts separated by eight eligible quiet periods. Their labels
  // and segment floors previously exhausted a 480px axis and set scale to 0.
  diagram.events = Array.from({ length: 18 }, (_, index) => ({
    id: `event_${index}`,
    at: new Date(start + Math.floor(index / 2) * (35 * 60 * 60000) + (index % 2) * 10 * 60000).toISOString(),
    title: `Event ${index}`,
    lane: 'release',
  }));
  return diagram;
}

test('timeline: automatic breaks leave room for proportional time on a narrow axis', async () => {
  const report = await layoutOf(crowdedBreaksDiagram());
  assert.ok(report.breaks.length > 0, 'eligible quiet periods still compress');
  assert.ok(report.scalePxPerMinute > 0, 'distinct instants must retain a positive scale');
  assert.ok(report.events.every((event, index, all) => !index || event.x > all[index - 1].x), 'distinct instants must not collapse to one x');
  for (const segment of report.segments) {
    assert.ok(segment.x0 <= segment.x1);
    assert.ok(segment.x1 <= report.viewBox[0] - 28 - 72, 'segments stay within the authored axis');
  }
  for (const gap of report.breaks) assert.ok(gap.x1 <= report.viewBox[0] - 28 - 72, 'breaks stay within the authored axis');
  const result = await run(crowdedBreaksDiagram());
  assert.equal(result.status, 0, result.stderr);
  const html = fs.readFileSync(result.output, 'utf8');
  assert.equal((html.match(/data-timeline-break=""/g) || []).length, report.breaks.length);
  const receipt = checkRenderOutputHtml(fs.readFileSync(result.output, 'utf8'));
  assert.equal(receipt.ok, true, JSON.stringify(receipt.checks.filter((entry) => !entry.ok)));
});

test('timeline: wide-reader lane labels keep their default axis', async () => {
  const diagram = clone(small);
  delete diagram.layout;
  diagram.lanes[0].label = 'Payment incident response and escalation coordination team '.repeat(2);
  const automatic = await layoutOf(diagram);
  assert.ok(automatic.segments[0].x1 > automatic.segments[0].x0);
  assert.ok(automatic.events.every((card, index, cards) => cards.every((other, j) => index === j || !overlap(card, other))));
  diagram.layout = { width: 960 };
  const explicit = await layoutOf(diagram);
  assert.equal(explicit.viewBox[0], automatic.viewBox[0]);
});

test('timeline: a tall diagram with a wide lane passes the desktop text floor', async () => {
  const diagram = clone(small);
  delete diagram.layout;
  diagram.lanes[0].label = 'Payment incident response and escalation coordination team '.repeat(2);
  diagram.events = Array.from({ length: 80 }, (_, i) => ({ id: `e${i}`, at: '2026-10-01T10:00:00Z', title: `Event ${i}`, lane: 'release' }));
  diagram.events.push({ id: 'later', at: '2026-10-01T10:10:00Z', title: 'Later', lane: 'release' });
  const report = await layoutOf(diagram);
  assert.ok(report.events.at(-1).x > report.events[0].x);
  assert.ok(report.ticks.length >= 2);
  const result = await run(diagram);
  assert.equal(result.status, 0, result.stderr);
  const receipt = checkRenderOutputHtml(fs.readFileSync(result.output, 'utf8'));
  assert.equal(receipt.composition.desktopReadability.budgetBasis, 'legacy-930');
  assert.equal(receipt.composition.desktopReadability.hardFloorMet, true);
  diagram.layout = { width: 960 };
  const explicit = await run(diagram);
  assert.equal(explicit.status, 0, explicit.stderr);
  const original = checkRenderOutputHtml(fs.readFileSync(explicit.output, 'utf8'));
  assert.equal(original.composition.desktopReadability.hardFloorMet, false);
});

for (const laneCount of [14, 30]) test(`timeline: ${laneCount} occupied lanes with separate events meet the desktop text floor`, async () => {
  const diagram = clone(small);
  delete diagram.layout;
  diagram.lanes = Array.from({ length: laneCount }, (_, i) => ({ id: `l${i}`, label: i ? `Lane ${i}` : 'Payment incident response and escalation coordination team '.repeat(2) }));
  diagram.events = diagram.lanes.map((lane, i) => ({ id: `e${i}`, lane: lane.id, at: new Date(Date.UTC(2026, 9, 1, 0, i)).toISOString(), title: `Event ${i}` }));
  const result = await run(diagram);
  assert.equal(result.status, 0, result.stderr);
  const receipt = checkRenderOutputHtml(fs.readFileSync(result.output, 'utf8'));
  assert.equal(receipt.composition.desktopReadability.budgetBasis, 'legacy-930');
  assert.equal(receipt.composition.desktopReadability.hardFloorMet, true);
  const automatic = await layoutOf(diagram);
  diagram.layout = { width: 960 };
  const authored = await layoutOf(diagram);
  const automaticAxisWidth = diagram.layout.width + automatic.viewBox[0] - authored.viewBox[0];
  assert.ok(automaticAxisWidth >= 420);
  const explicit = await run(diagram);
  assert.equal(explicit.status, 0, explicit.stderr);
  const original = checkRenderOutputHtml(fs.readFileSync(explicit.output, 'utf8'));
  assert.equal(original.composition.desktopReadability.hardFloorMet, false);
});

test('timeline: widen for every overflowing translation without replacing any translation', (t) => {
  const validate = axisShowcase(t, 'timeline', renderer, compileTimeline);
  const diagram = {
    meta: { evidence: 'illustrative', locale: 'zh-TW', translations: {
      'legend.timeline.change': '將資料欄位與同步規則移轉到新版服務，以便各區域繼續查詢與處理生產資料庫版本2',
      'legend.timeline.recovery': '讀取暫存備份並還原資料的同步與查詢服務'.repeat(3),
    } },
    layout: { width: 480 },
    events: [
      { id: 'switch', at: '2026-10-04T01:29:00+08:00', title: '開始移轉', kind: 'change' },
      { id: 'restored', at: '2026-10-04T02:36:00+08:00', title: '完成移轉', kind: 'recovery' },
    ],
  };
  const diagnostic = failedDiagnostic(validate(diagram), 'legend/label-too-wide');
  assert.equal(diagnostic.subject.path, '/meta/translations/legend.timeline.change');
  assert.ok(diagnostic.evidence.minimumLegendWidthPx > diagnostic.evidence.measuredWidthPx);
  const repair = diagnostic.evidence.verifiedRepair;
  const width = suggestedAxisWidth(diagnostic);
  assert.ok(width > diagram.layout.width);
  assert.deepEqual(repair, {
    kind: 'optional-layout-width', scope: 'complete-timeline-compile',
    changes: [{ op: 'replace', path: '/layout/width', value: width }],
  });
  applyRepairChanges(diagram, repair.changes);
  assert.equal(validate(diagram).ok, true);
  diagram.layout.width = 480;
  diagram.meta.translations['legend.timeline.recovery'] = '正在讀取備份並還原資料庫中'.repeat(15);
  const tooLarge = failedDiagnostic(validate(diagram), 'legend/label-too-wide');
  assert.equal(tooLarge.subject.path, '/meta/translations/legend.timeline.recovery');
  assert.equal(tooLarge.evidence.candidateAxisWidthPx, 3166);
  assert.equal(tooLarge.evidence.verifiedRepair, undefined);
  assert.match(tooLarge.supportedFixes.join(' '), /^Shorten \/meta\/translations\/legend\.timeline\.recovery\b/);
  diagram.meta.translations['legend.timeline.recovery'] = '完成資料還原';
  diagram.layout.width = suggestedAxisWidth(failedDiagnostic(validate(diagram), 'legend/label-too-wide'));
  const repaired = validate(diagram);
  assert.ok(repaired.ok, JSON.stringify(repaired.diagnostics));
});

test('timeline: a verified width adds the layout parent only when it is absent', t => {
  const validate = axisShowcase(t, 'timeline', renderer, compileTimeline);
  const key = 'legend.timeline.recovery';
  const diagram = {
    meta: { evidence: 'illustrative', locale: 'zh-TW', translations: {
      [key]: '讀取暫存備份並還原資料的同步與查詢服務'.repeat(4),
    } },
    events: [
      { id: 'switch', at: '2026-10-04T01:29:00+08:00', title: '開始移轉', kind: 'change' },
      { id: 'restored', at: '2026-10-04T02:36:00+08:00', title: '完成移轉', kind: 'recovery' },
    ],
  };
  for (const [layout, path] of [[undefined, '/layout'], [{ breaks: 'none' }, '/layout/width']]) {
    const candidate = { ...structuredClone(diagram), layout };
    const issue = failedDiagnostic(validate(candidate), 'legend/label-too-wide');
    assert.equal(issue.subject.path, `/meta/translations/${key}`);
    const repair = issue.evidence.verifiedRepair;
    assert.equal(repair?.kind, 'optional-layout-width');
    const width = suggestedAxisWidth(issue);
    assert.deepEqual(repair.changes, [{ op: 'add', path, value: layout ? width : { width } }]);
    applyRepairChanges(candidate, repair.changes);
    assert.deepEqual(candidate.layout, { ...layout, width });
    assert.equal(validate(candidate).ok, true);
  }
});

test('timeline: a 14-lane legend can widen into the wide Reader without shortening translations', (t) => {
  const validate = axisShowcase(t, 'timeline', renderer, compileTimeline);
  const lanes = Array.from({ length: 14 }, (_, index) => ({ id: `lane-${index}`, label: `Lane ${index + 1}` }));
  const diagram = {
    meta: { evidence: 'illustrative', locale: 'zh-TW', translations: {
      'legend.timeline.change': '資料欄位與同步規則正式移轉',
      'legend.timeline.recovery': '讀取暫存備份並還原資料的同步與查詢服務'.repeat(6) + '（備份服務）',
    } },
    layout: { width: 480 },
    lanes,
    events: lanes.map(({ id: lane }, index) => ({
      id: `event-${index}`, title: '資料移轉', lane, kind: index ? 'recovery' : 'change',
      at: new Date(Date.UTC(2026, 9, 4, 0, index)).toISOString(),
    })),
  };
  const standard = failedDiagnostic(validate(diagram, 'standard'), 'legend/label-too-wide');
  failedDiagnostic(validate({ ...diagram, layout: { width: suggestedAxisWidth(standard) } }), 'composition/desktop-readability');

  const issue = failedDiagnostic(validate(diagram), 'legend/label-too-wide');
  assert.ok(issue.evidence.legendWidthProbes > 0 && issue.evidence.legendWidthProbes <= 12);
  const width = suggestedAxisWidth(issue);
  const repaired = validate({ ...diagram, layout: { width } });
  assert.ok(repaired.ok, JSON.stringify(repaired.diagnostics));
  assert.equal(repaired.composition.desktopReadability.budgetBasis, 'recognized-declared-wide');
});

test('timeline: 10,000 events concentrated at one instant rule out an unreadable legend repair without repacking', (t) => {
  const validate = axisShowcase(t, 'timeline', renderer, compileTimeline);
  const key = 'legend.timeline.change';
  const diagram = {
    meta: { evidence: 'illustrative', locale: 'zh-TW', translations: {
      [key]: '資料同步與備份流程 Phase complete'.repeat(10),
    } },
    layout: { width: 480 },
    events: Array.from({ length: 10_000 }, (_, index) => ({
      id: `event-${index}`, at: '2026-10-04T01:29:00Z', title: 'Milestone',
      kind: index === 0 ? 'recovery' : 'change',
    })),
  };
  for (const lastTimestamp of ['2026-10-04T01:29:00Z', '2026-10-04T01:30:00Z']) {
    diagram.events.at(-1).at = lastTimestamp;
    const issue = failedDiagnostic(validate(diagram), 'legend/label-too-wide');
    assert.equal(issue.subject.path, `/meta/translations/${key}`);
    assert.equal(issue.evidence.legendWidthProbes, 0, lastTimestamp);
    assert.match(issue.supportedFixes.join(' '), /^Shorten \/meta\/translations\/legend\.timeline\.change\b/);
  }
});

test('timeline: a 9,999-event millisecond burst rules out an unreadable legend repair without repacking', (t) => {
  const validate = axisShowcase(t, 'timeline', renderer, compileTimeline);
  const key = 'legend.timeline.change';
  const start = Date.UTC(2026, 10, 1);
  const diagram = {
    meta: { evidence: 'observed', locale: 'en', translations: { [key]: 'Long legend '.repeat(22) } },
    layout: { width: 480, breaks: 'none' },
    events: Array.from({ length: 10_000 }, (_, index) => ({
      id: `e${index}`,
      at: new Date(start + (index === 9999 ? 86_400_000 : index)).toISOString(),
      title: 'Event',
      kind: index === 0 ? 'alert' : 'change',
    })),
  };
  const before = performance.now();
  const issue = failedDiagnostic(validate(diagram), 'legend/label-too-wide');
  const elapsedMs = Math.round(performance.now() - before);
  t.diagnostic(`Showcase validation took ${elapsedMs} ms`);
  assert.equal(issue.subject.path, `/meta/translations/${key}`);
  assert.equal(issue.evidence.legendWidthProbes, 0);
});

test('timeline: an unreadably wide change legend points to its authored translation', (t) => {
  const validate = axisShowcase(t, 'timeline', renderer, compileTimeline);
  const key = 'legend.change.added';
  const diagram = {
    meta: { evidence: 'illustrative', locale: 'zh-TW', translations: { [key]: '新增資料同步與備份流程'.repeat(30) } },
    layout: { width: 480 },
    events: [{ id: 'start', title: '開始移轉', at: '2026-10-04T01:29:00+08:00', change: 'added' }],
  };
  const issue = failedDiagnostic(validate(diagram), 'legend/label-too-wide');
  assert.equal(issue.subject.path, `/meta/translations/${key}`);
  assert.match(issue.supportedFixes.join(' '), /^Shorten \/meta\/translations\/legend\.change\.added\b/);
  const standard = failedDiagnostic(validate(diagram, 'standard'), 'legend/label-too-wide');
  assert.equal(validate({ ...diagram, layout: { width: suggestedAxisWidth(standard) } }, 'standard').ok, true);
  diagram.meta.translations[key] = '新增同步流程';
  const repaired = validate(diagram);
  assert.equal(repaired.ok, true, JSON.stringify(repaired.diagnostics));
});
