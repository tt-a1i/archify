import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runRendererInProcess } from './helpers/renderer.mjs';
import { createScratchDirectory } from './helpers/scratch-directory.mjs';
import { compileTimeline } from '../archify/renderers/timeline/render-timeline.mjs';
import { timeline as validateTimelineSchema } from '../archify/renderers/shared/generated-validators.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const renderer = path.resolve(__dirname, '..', 'archify', 'renderers', 'timeline', 'render-timeline.mjs');
const template = fs.readFileSync(path.resolve(__dirname, '..', 'archify', 'assets', 'template.html'), 'utf8');

const plan = () => ({
  schema_version: 1,
  diagram_type: 'timeline',
  meta: { title: 'Project plan', evidence: 'illustrative' },
  lanes: [{ id: 'build', label: 'Build' }, { id: 'docs', label: 'Docs' }],
  events: [
    { id: 'kickoff', at: '2026-03-02', title: 'Kickoff', lane: 'build' },
    { id: 'beta', at: '2026-06-30', title: 'Beta', lane: 'build', kind: 'change' },
    { id: 'guide', at: '2026-08-14', title: 'User guide', lane: 'docs' },
    { id: 'launch', at: '2027-02-26', title: 'Launch', lane: 'build', kind: 'action' },
  ],
});

async function render(diagram, extra = []) {
  const directory = createScratchDirectory(path.join(os.tmpdir(), 'archify-timeline-date-'));
  const input = path.join(directory, 'plan.timeline.json');
  const output = path.join(directory, 'plan.html');
  fs.writeFileSync(input, JSON.stringify(diagram));
  return { ...await runRendererInProcess([renderer, input, output, ...extra], { cwd: directory }), output };
}

function diagnosticsOf(diagram) {
  try {
    compileTimeline(diagram, { template });
  } catch (error) {
    // Only validation failures carry diagnostics; anything else is a real failure.
    if (!Array.isArray(error.archifyDiagnostics)) throw error;
    return error.archifyDiagnostics;
  }
  return [];
}

test('timeline date-only: the schema accepts calendar dates and still requires an offset on timestamps', () => {
  for (const at of ['2026-03-02', '2026-03-02T10:00:00Z', '2026-03-02T10:00+05:30']) {
    const diagram = plan();
    diagram.events = [{ id: 'one', at, title: 'One' }];
    delete diagram.lanes;
    assert.equal(validateTimelineSchema(diagram), true, at);
  }
  for (const at of ['2026-3-2', '2026-03-02T10:00:00', '2026-03-02T', '20260302', '2026-03-02Z']) {
    const diagram = plan();
    diagram.events = [{ id: 'one', at, title: 'One' }];
    delete diagram.lanes;
    assert.equal(validateTimelineSchema(diagram), false, at);
  }
});

test('timeline date-only: cards, ticks, caption and passport show days without clock, offset or zone', async () => {
  const result = await render(plan());
  assert.equal(result.status, 0, result.stderr);
  const html = fs.readFileSync(result.output, 'utf8');
  const caption = html.match(/data-timeline-axis-caption=""[^>]*>([^<]*)</)?.[1];
  assert.equal(caption, 'Time: 2026-03-02 – 2027-02-26');
  const cards = [...html.matchAll(/class="t-[a-z]+ tl-time"[^>]*>([^<]*)</g)].map(([, label]) => label);
  assert.deepEqual(cards, ['2026-03-02', '2026-06-30', '2026-08-14', '2027-02-26'], 'the year is shown because the events span two years');
  const ticks = [...html.matchAll(/class="t-muted tl-tick"[^>]*>([^<]*)</g)].map(([, label]) => label);
  assert.ok(ticks.length > 1, ticks.join(', '));
  for (const tick of ticks) assert.match(tick, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(html.includes('Build › 2026-03-02'), 'the accessible context names the date');
  assert.doesNotMatch(html, /\b00:00\b|UTC[+-]/);
});

test('timeline date-only: one-year plans drop the year, ticks fall on whole days and spacing is proportional', async () => {
  const diagram = plan();
  diagram.events = diagram.events.slice(0, 3);
  const html = fs.readFileSync((await render(diagram)).output, 'utf8');
  const cards = [...html.matchAll(/class="t-[a-z]+ tl-time"[^>]*>([^<]*)</g)].map(([, label]) => label);
  assert.deepEqual(cards, ['03-02', '06-30', '08-14']);
  const layout = await render(diagram, ['--layout-json']);
  assert.equal(layout.status, 0, layout.stderr);
  const report = JSON.parse(layout.stdout);
  assert.deepEqual(report.events.map(({ t }) => t), ['2026-03-02', '2026-06-30', '2026-08-14'].map(Date.parse));
  const day = 24 * 60 * 60 * 1000;
  for (const { t } of report.ticks) assert.equal(t % day, 0, `tick ${new Date(t).toISOString()} is not a whole day`);
});

test('timeline date-only: a single day states its date once in the caption', async () => {
  const diagram = plan();
  diagram.events = [
    { id: 'freeze', at: '2026-05-04', title: 'Code freeze', lane: 'build' },
    { id: 'notes', at: '2026-05-04', title: 'Release notes', lane: 'docs' },
  ];
  const html = fs.readFileSync((await render(diagram)).output, 'utf8');
  assert.equal(html.match(/data-timeline-axis-caption=""[^>]*>([^<]*)</)?.[1], 'Time: 2026-05-04');
});

test('timeline date-only: dates and timestamps cannot be mixed in one timeline', () => {
  for (const [index, at, form] of [[2, '2026-08-14T09:00:00Z', 'a date and time'], [0, '2026-03-02T09:00:00+01:00', 'only a date']]) {
    const diagram = plan();
    diagram.events[index].at = at;
    const diagnostic = diagnosticsOf(diagram).find(({ code }) => code === 'timeline/mixed-time-precision');
    assert.ok(diagnostic, at);
    assert.equal(diagnostic.subject.path, index === 0 ? '/events/1/at' : `/events/${index}/at`);
    assert.match(diagnostic.message, new RegExp(`has ${form}`));
  }
});

test('timeline date-only: meta.timezone is refused because it cannot affect calendar dates', () => {
  const diagram = plan();
  diagram.meta.timezone = 'Europe/Berlin';
  const diagnostic = diagnosticsOf(diagram).find(({ code }) => code === 'timeline/date-only-timezone');
  assert.ok(diagnostic);
  assert.equal(diagnostic.subject.path, '/meta/timezone');
});

test('timeline date-only: impossible calendar dates are rejected', () => {
  for (const at of ['2026-02-30', '2025-02-29', '2100-02-29', '2026-04-31', '2026-13-01', '2026-00-10']) {
    const diagram = plan();
    diagram.events[1].at = at;
    const diagnostic = diagnosticsOf(diagram).find(({ code }) => code === 'timeline/invalid-timestamp');
    assert.ok(diagnostic, at);
    assert.match(diagnostic.message, /not a valid calendar date/);
  }
  const leap = plan();
  leap.events[1].at = '2028-02-29';
  assert.deepEqual(diagnosticsOf(leap), []);
});
