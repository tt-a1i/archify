import { axisShowcase, failedDiagnostic, suggestedAxisWidth } from './helpers/showcase-validation.mjs';
import { test } from 'node:test';
import { createScratchDirectory } from './helpers/scratch-directory.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileWaterfall } from '../archify/renderers/waterfall/render-waterfall.mjs';
import { applyRepairChanges } from '../archify/renderers/shared/reference-repair.mjs';
import { checkRenderOutputHtml } from '../archify/scripts/check-render-output.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const skillRoot = path.resolve(__dirname, '..', 'archify');
const renderer = path.join(skillRoot, 'renderers', 'waterfall', 'render-waterfall.mjs');
const small = JSON.parse(fs.readFileSync(path.join(skillRoot, 'examples', 'checkout-request.waterfall.json'), 'utf8'));
const large = JSON.parse(fs.readFileSync(path.join(skillRoot, 'examples', 'example-rebuild.waterfall.json'), 'utf8'));
const clone = (value) => JSON.parse(JSON.stringify(value));

test('waterfall rejects positive durations lost when added to an epoch timestamp', () => {
  const start = 1700000000000;
  const span = { id: 'request', name: 'Request', start, duration: 0.0001 };
  const diagram = { meta: { title: 'Trace', evidence: 'measured' }, spans: [span] };
  assert.throws(() => compileWaterfall(diagram), error => {
    const [issue] = error.archifyDiagnostics;
    assert.equal(error.archifyDiagnostics.length, 1);
    assert.equal(issue.code, 'waterfall/invalid-timing');
    assert.deepEqual(issue.subject, { diagramType: 'waterfall', nodeId: 'request', path: '/spans/0/duration' });
    assert.deepEqual(issue.evidence, { start, end: null, duration: 0.0001, status: 'ok' });
    assert.deepEqual(issue.supportedFixes, ['Express span start timestamps relative to a common trace origin so the positive duration remains representable.']);
    return true;
  });
  span.start = 0;
  assert.match(compileWaterfall(diagram).renderSvg(), /data-waterfall-total="0\.0001"/);
  for (const timing of [{ duration: 0 }, { end: start }, { status: 'incomplete' }]) {
    diagram.spans[0] = { id: span.id, name: span.name, start, ...timing };
    assert.match(compileWaterfall(diagram).renderSvg(), /data-node-id="request"/);
  }
});

test('waterfall checks localized operation headings against the first visible tick in showcase', t => {
  const validate = axisShowcase(t, 'waterfall', renderer, compileWaterfall);
  const key = 'waterfall.operation';
  const caption = '完整請求的每一項操作與詳細資訊'.repeat(2);
  const draft = clone(small);
  Object.assign(draft.meta, { locale: 'zh-TW', translations: { [key]: caption } });
  const code = 'waterfall/operation-caption-overlap';
  const clearHeading = clone(draft);
  clearHeading.meta.translations[key] = '操作';
  assert.deepEqual(layoutOf(draft), layoutOf(clearHeading), 'the caption does not move the trace');
  const result = run(draft);
  assert.equal(result.status, 0, result.stderr);
  const html = fs.readFileSync(result.output, 'utf8');
  const headerRect = html.match(/<g data-waterfall-evidence="[^"]*">\s*<rect[^>]*\by="(\d+)"[^>]*\bheight="(\d+)"/);
  const headerBottom = Number(headerRect[1]) + Number(headerRect[2]);
  const headingY = Number(html.match(new RegExp(`y="(\\d+)"[^>]*wf-caps[^>]*>${caption}`))[1]);
  const tickY = Number(html.match(/y="(\d+)" class="t-muted wf-num"[^>]*>0 ms/)[1]);
  assert.ok(headingY - 10 >= headerBottom + 4, 'the heading clears the top evidence header');
  assert.ok(tickY - headingY >= 14, 'the heading clears the axis tick labels');
  const indicOverflow = clone(draft);
  Object.assign(indicOverflow.meta, { locale: 'en', translations: { [key]: 'संचालन और अवधि '.repeat(12) } });
  failedDiagnostic(validate(indicOverflow), code);
  const review = clone(draft);
  review.spans[0].change = 'modified';
  failedDiagnostic(validate(review), code);
  draft.layout = { width: 480 };
  const issue = failedDiagnostic(validate(draft), code);
  assert.deepEqual(issue.subject, { diagramType: 'waterfall', path: `/meta/translations/${key}` });
  assert.ok(issue.evidence.operationRightPx > issue.evidence.firstTickLeftPx - 4);
  assert.ok(issue.evidence.firstTickLeftPx < issue.evidence.axisStartX);
  assert.ok(issue.supportedFixes.some(fix => fix.includes(`/meta/translations/${key}`)));
  assert.equal(validate(draft, 'standard').ok, true);
  for (const translation of ['操作', `${caption} {unexpected}`]) {
    draft.meta.translations[key] = translation;
    assert.equal(validate(draft).ok, true, translation);
  }
  const singleSpan = {
    layout: { width: 480 },
    meta: { title: 'Trace', locale: 'en', evidence: 'measured', translations: { [key]: 'Completed operations in this trace' } },
    spans: [{ id: 'request', name: 'Request', start: 0, duration: 100 }],
  };
  const asciiOverlap = failedDiagnostic(validate(singleSpan), code);
  assert.ok(asciiOverlap.evidence.operationRightPx > asciiOverlap.evidence.firstTickLeftPx - 4);
  singleSpan.meta.translations[key] = 'W'.repeat(35);
  failedDiagnostic(validate(singleSpan), code);
  for (const glyph of ['👨‍👩‍👧‍👦', '👍🏽', '🇹🇼']) {
    singleSpan.meta.translations[key] = glyph.repeat(8);
    assert.equal(validate(singleSpan).ok, true, glyph);
  }
  singleSpan.meta.translations[key] = 'वर्तमान अनुरोध के सभी संचालन';
  assert.equal(validate(singleSpan).ok, true);
  singleSpan.meta.translations[key] = `All${' '.repeat(90)}operations`;
  assert.equal(validate(singleSpan).ok, true);
  delete singleSpan.layout;
  singleSpan.meta.translations[key] = 'A '.repeat(82).trimEnd();
  failedDiagnostic(validate(singleSpan), code);
  singleSpan.meta.translations[key] = 'W'.repeat(300);
  failedDiagnostic(validate(singleSpan), code);
});

test('Waterfall attributes a parent cycle to its first member after the tail', () => {
  const spans = ['n1', 'n2', 'n3', 'n2'].map((parent, index) => ({
    id: `n${index}`, name: `Span ${index}`, parent, start: 0, duration: 10,
  }));
  const diagram = { meta: { title: 'Trace', evidence: 'illustrative' }, spans };
  assert.throws(() => compileWaterfall(diagram), error => {
    const [issue] = error.archifyDiagnostics;
    assert.equal(error.archifyDiagnostics.length, 1);
    assert.equal(issue.code, 'waterfall/cycle');
    assert.deepEqual(issue.subject, { diagramType: 'waterfall', nodeId: 'n2', path: '/spans/2/parent' });
    assert.deepEqual(issue.evidence, { cycle: ['n2', 'n3'], parentPaths: ['/spans/2/parent', '/spans/3/parent'] });
    return true;
  });
  delete spans[2].parent;
  assert.match(compileWaterfall(diagram).renderSvg(), /data-node-id="n0"/);
});

test('waterfall: verifies a single-edit parent while preserving trace timing and the visible legend', t => {
  const draft = clone(small);
  draft.spans[1].parent = 'requst';
  const diagnostic = failedDiagnostic(axisShowcase(t, 'waterfall', renderer, compileWaterfall)(draft), 'waterfall/missing-parent');
  assert.equal(diagnostic.subject.path, '/spans/1/parent');
  assert.deepEqual(diagnostic.evidence.candidates, ['request']);
  assert.equal(diagnostic.evidence.verifiedParentId, 'request');
  assert.match(diagnostic.supportedFixes[0], /^If span "request" is the recorded parent in the trace, /);
  const repair = diagnostic.evidence.verifiedRepair;
  assert.equal(repair.kind, 'source-confirmed-reference');
  assert.deepEqual(repair.changes, [{ op: 'replace', path: '/spans/1/parent', value: 'request' }]);
  assert.equal(draft.spans[1].parent, 'requst');
  applyRepairChanges(draft, repair.changes);
  assert.deepEqual(draft, small);
  const rendered = run(draft);
  assert.equal(rendered.status, 0, rendered.stderr);
  const html = fs.readFileSync(rendered.output, 'utf8');
  assert.equal(checkRenderOutputHtml(html).ok, true);
  assert.match(html, /data-legend=""/);
});

test('waterfall: a parent correction cannot introduce a cycle or certify conflicting recorded timing', () => {
  const template = fs.readFileSync(path.join(skillRoot, 'assets/template.html'), 'utf8');
  const draft = clone(small);
  draft.spans[1].parent = 'requst';
  draft.spans[0].parent = 'auth';
  assert.throws(() => compileWaterfall(draft, { template }), error => {
    const diagnostic = error.archifyDiagnostics.find(item => item.code === 'waterfall/missing-parent');
    assert.deepEqual(diagnostic.evidence.candidates, []);
    assert.equal(diagnostic.evidence.verifiedParentId, undefined);
    return true;
  });
  delete draft.spans[0].parent;
  draft.spans[0].duration = 42;
  assert.throws(() => compileWaterfall(draft, { template }), error => {
    const parent = error.archifyDiagnostics.find(item => item.code === 'waterfall/missing-parent');
    const timing = error.archifyDiagnostics.find(item => item.code === 'waterfall/invalid-timing');
    assert.deepEqual(parent.evidence.candidates, ['request']);
    assert.equal(parent.evidence.verifiedParentId, undefined);
    assert.equal(parent.evidence.verifiedRepair, undefined);
    assert.match(timing.message, /disagree/);
    assert.equal(timing.evidence.verifiedRepair, undefined);
    return true;
  });
});

test('waterfall: a localized header needs a verified readable canvas width', t => {
  const validate = axisShowcase(t, 'waterfall', renderer, compileWaterfall);
  const draft = clone(small);
  const key = 'waterfall.wall';
  const label = '完整請求的實際經過時間';
  draft.layout = { width: 480 };
  draft.meta.locale = 'zh-TW';
  draft.meta.translations = { [key]: label.repeat(2) + ' {duration}', 'waterfall.evidence.illustrative': '示意' };
  assert.equal(validate(draft).ok, true, '22-char Chinese wall translation fits the rendered 480px waterfall canvas');

  draft.meta.translations[key] = label.repeat(5) + ' {duration}';
  draft.meta.translations['waterfall.unit.ms'] = label.repeat(8);

  const code = 'waterfall/header-overflow';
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
  const extreme = clone(draft);
  extreme.meta.translations[key] = label.repeat(22) + ' {duration}';
  const tooWide = failedDiagnostic(validate(extreme), code);
  assert.equal(tooWide.subject.path, issue.subject.path);
  assert.equal(tooWide.evidence.verifiedRepair, undefined);
  assert.deepEqual(tooWide.supportedFixes, [`Shorten /meta/translations/${key} while preserving its meaning.`]);

  applyRepairChanges(draft, verifiedRepair.changes);
  assert.equal(validate(draft).ok, true);
  const rendered = run(draft);
  assert.equal(rendered.status, 0, rendered.stderr);
  const html = fs.readFileSync(rendered.output, 'utf8');
  assert.match(html, /data-legend=""/);
  assert.ok(html.includes(label.repeat(5)));
  assert.ok(Number(html.match(/<svg viewBox="0 0 (\d+) /)[1]) >= requiredCanvasWidthPx);
  assert.equal(checkRenderOutputHtml(html).ok, true);
});

function run(diagram, extra = []) {
  const directory = createScratchDirectory(path.join(os.tmpdir(), 'archify-waterfall-'));
  const input = path.join(directory, 'candidate.waterfall.json');
  const output = path.join(directory, 'candidate.html');
  fs.writeFileSync(input, JSON.stringify(diagram));
  return { ...spawnSync(process.execPath, [renderer, input, output, ...extra], { cwd: directory, encoding: 'utf8', timeout: 10000 }), input, output };
}
function layoutOf(diagram) {
  const result = run(diagram, ['--layout-json']);
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

test('waterfall: nonzero origins preserve distinct ticks and accessible timing', () => {
  const diagram = clone(small);
  diagram.spans = [{ id: 'request', name: 'Request', start: 0.0091, duration: 0.000004 }];
  const result = run(diagram);
  assert.equal(result.status, 0, result.stderr);
  const html = fs.readFileSync(result.output, 'utf8');
  const labels = [...html.matchAll(/class="t-muted wf-num"[^>]*text-anchor="middle">([^<]+)<\/text>/g)].map(match => match[1]);
  assert.ok(labels.length >= 2);
  assert.equal(new Set(labels).size, labels.length);
  const values = labels.map(label => Number(label.replace(/ ms$/, '').replaceAll(',', '')));
  assert.ok(values.every((value, index) => value >= 0.0091 && value <= 0.009104000000000001 && (!index || value > values[index - 1])));
  assert.match(html, /aria-label="[^"]*0\.0091–0\.009104 ms/);
});

test('waterfall: both examples render and pass the showcase artifact checks', () => {
  for (const diagram of [small, large]) {
    const result = run(diagram);
    assert.equal(result.status, 0, result.stderr);
    const root = fs.readFileSync(result.output, 'utf8').match(/<svg\b[^>]*>/)?.[0];
    assert.match(root, /data-reader-fit="width-first"/);
    assert.match(root, /data-reader-min-text="7\.5"/);
    const receipt = checkRenderOutputHtml(fs.readFileSync(result.output, 'utf8'));
    assert.equal(receipt.ok, true, JSON.stringify(receipt.checks.filter((entry) => !entry.ok)));
    assert.equal(receipt.composition.summary.errors, 0);
  }
});

test('waterfall: bar geometry is exactly the recorded timing on one axis', () => {
  const report = layoutOf(small);
  assert.equal(report.wall, 1200);
  const x = (t) => report.axis.x0 + t * report.pxPerUnit;
  for (const row of report.rows) {
    const span = small.spans.find((candidate) => candidate.id === row.id);
    const end = span.end ?? span.start + span.duration;
    assert.ok(Math.abs(row.x0 - x(span.start)) < 0.01, `${row.id} start`);
    assert.ok(Math.abs(row.x1 - x(end)) < 0.01, `${row.id} end`);
  }
  // Concurrent siblings overlap; the request bar spans the whole wall clock.
  const rows = Object.fromEntries(report.rows.map((row) => [row.id, row]));
  assert.ok(rows.discount.x0 === rows.inventory.x0 && rows.discount.x1 < rows.inventory.x1);
  assert.equal(rows.request.x1 - rows.request.x0, report.axis.x1 - report.axis.x0);
  // Children follow their parent, depth-first by start time.
  assert.deepEqual(report.rows.map((row) => row.id), ['request', 'auth', 'inventory', 'discount', 'payment', 'save']);
});

test('waterfall: large timestamps terminate when tick increments are below floating-point resolution', () => {
  const diagram = clone(small);
  diagram.spans = [{ id: 'request', name: 'Request', start: 1e16, end: 1e16 + 2 }];
  const result = run(diagram, ['--layout-json']);
  assert.equal(result.status, 0, result.stderr || result.error?.message);
  const report = JSON.parse(result.stdout);
  assert.equal(report.wall, 2);
  assert.equal(report.rows[0].label, '2 ms');
  assert.ok(Number.isFinite(report.rows[0].x0));
  assert.ok(Number.isFinite(report.rows[0].x1));
  assert.ok(report.rows[0].x1 > report.rows[0].x0);
});

test('waterfall: an overflowing default axis retries at a narrower width', t => {
  const validate = axisShowcase(t, 'waterfall', renderer, compileWaterfall);
  const diagram = {
    meta: { evidence: 'measured' },
    spans: [{ id: 'request', name: 'Request', start: 0, duration: 4.224858988840549e-306 }],
  };
  for (const quality of ['standard', 'showcase']) {
    const receipt = validate(diagram, quality);
    assert.equal(receipt.ok, true, `${quality}: ${JSON.stringify(receipt.diagnostics)}`);
  }
});

test('waterfall: unrepresentable derived timing is rejected without writing invalid geometry', () => {
  for (const span of [
    { id: 'request', name: 'Request', start: 1e308, duration: 1e308 },
    { id: 'request', name: 'Request', start: 0, duration: Number.MIN_VALUE },
  ]) {
    const diagram = clone(small);
    diagram.spans = [span];
    const result = run(diagram);
    assert.equal(result.status, 1, result.stderr || result.error?.message);
    assert.match(result.stderr, /finite/);
    assert.equal(fs.existsSync(result.output), false);
    const cli = spawnSync(process.execPath, [path.join(skillRoot, 'bin/archify.mjs'), 'validate', 'waterfall', result.input, '--json'], { encoding: 'utf8', timeout: 10000 });
    assert.equal(cli.status, 1, cli.stderr || cli.stdout);
    const receipt = JSON.parse(cli.stdout);
    const diagnostic = receipt.diagnostics.find(({ code }) => code === 'waterfall/invalid-timing');
    assert.ok(diagnostic, cli.stdout);
    assert.ok(diagnostic.supportedFixes.length > 0, cli.stdout);
  }
});

test('waterfall: finite very large timing labels do not overflow while formatting', () => {
  for (const timing of [{ start: 1e307, end: 1.1e307 }, { start: 0, end: Number.MAX_VALUE }]) {
    const diagram = clone(small);
    diagram.spans = [{ id: 'request', name: 'Request', ...timing }];
    const result = run(diagram);
    assert.equal(result.status, 0, result.stderr || result.error?.message);
    const html = fs.readFileSync(result.output, 'utf8');
    assert.doesNotMatch(html, /(?:NaN|Infinity|∞)/);
  }
});

test('waterfall: percentages name their denominator and are never summed into the parent', () => {
  const html = fs.readFileSync(run(small).output, 'utf8');
  assert.match(html, /data-node-id="payment"[^>]*aria-label="[^"]*400–1,050 ms · 650 ms · 54% of 1,200 ms wall-clock/);
  assert.match(html, /data-waterfall-total="1200"[^>]*>Wall-clock 1,200 ms/);
  assert.match(html, /data-waterfall-evidence="illustrative"/);
});

test('waterfall: small fractional values keep nonzero duration labels', () => {
  for (const duration of [0.004, 0.00004, 1e-8]) {
    const diagram = clone(small);
    diagram.spans = [{ id: 'request', name: 'Request', start: 0, duration }];
    const result = run(diagram);
    assert.equal(result.status, 0, result.stderr);
    const html = fs.readFileSync(result.output, 'utf8');
    const durationText = `${String(duration).replace('.', '\\.')} ms`;
    assert.match(html, new RegExp(durationText));
    assert.match(html, new RegExp(`data-node-id="request"[^>]*aria-label="[^"]*${durationText}[^"]*"`));
    const tickLabels = [...html.matchAll(/class="t-muted wf-num"[^>]*text-anchor="middle">([^<]+)<\/text>/g)].map((match) => match[1]);
    assert.ok(tickLabels.length > 1, 'axis must render tick labels');
    for (let i = 1; i < tickLabels.length; i += 1) {
      assert.notEqual(tickLabels[i], tickLabels[i - 1], 'adjacent ticks must have distinct labels');
    }
    assert.ok(new Set(tickLabels).size > 1, 'distinct positive ticks must not all round to zero');
    const report = layoutOf(diagram);
    assert.notEqual(report.rows[0].label, '0 ms');
  }
});

test('waterfall: a short operation keeps its duration label beside the bar', () => {
  const diagram = clone(small);
  diagram.spans.push({ id: 'cache', name: 'Read cache', start: 400, duration: 4, parent: 'payment' });
  const row = layoutOf(diagram).rows.find((entry) => entry.id === 'cache');
  assert.equal(row.label, '4 ms');
  assert.notEqual(row.placement, 'inside');
});

test('waterfall: an incomplete span is an open lower bound, not a measured duration', () => {
  const diagram = clone(small);
  diagram.spans.push({ id: 'webhook', name: 'Await webhook', start: 1100, parent: 'request', status: 'incomplete' });
  const report = layoutOf(diagram);
  const row = report.rows.find((entry) => entry.id === 'webhook');
  assert.equal(row.open, true);
  assert.equal(row.end, report.wall);
  assert.equal(row.label, 'incomplete, ≥ 100 ms');
});

function failure(mutate) {
  const diagram = clone(small);
  mutate(diagram);
  const result = run(diagram);
  assert.notEqual(result.status, 0, 'renderer accepted invalid timing');
  return result.stderr;
}

test('waterfall: invalid timing and parent cycles are refused', () => {
  assert.match(failure((d) => { d.spans[1].end = -5; delete d.spans[1].duration; }), /\/spans\/1\/end/);
  assert.match(failure((d) => { d.spans[0].end = 900; d.spans[0].start = 1000; }), /waterfall\/invalid-timing/);
  assert.match(failure((d) => { d.spans[1].end = 500; }), /disagree/);
  assert.match(failure((d) => { delete d.spans[1].duration; }), /must be marked status "incomplete"/);
  assert.match(failure((d) => { d.spans[1].parent = 'missing'; }), /waterfall\/missing-parent/);
  assert.match(failure((d) => { d.spans[0].parent = 'auth'; }), /waterfall\/cycle/);
});

test('waterfall: timing agreement scales tolerance across small values and epoch-sized timestamps', () => {
  // Small values keep the 1e-9 agreement floor, zero-duration spans stay valid, and disagreements fail.
  const check = (span) => {
    const diagram = clone(small);
    diagram.spans = [{ id: 'job', name: 'Step', ...span }];
    return compileWaterfall(diagram, { qualityProfile: 'standard' });
  };
  assert.equal(check({ start: 0, end: 0, duration: 0 }).buildLayoutReport().wall, 0);
  assert.equal(check({ start: 0.1, end: 0.3, duration: 0.2 }).buildLayoutReport().rows.length, 1);
  assert.equal(check({ start: 0.1, end: 0.3, duration: 0.2 + 5e-10 }).buildLayoutReport().rows.length, 1);
  assert.throws(() => check({ start: 0.1, end: 0.3, duration: 0.2 + 2e-9 }), /disagree/);

  // Epoch-second and epoch-millisecond starts accept decimal-equal values and reject genuine disagreements.
  for (const [start, end, duration, wrongDuration] of [
    [1700000000.1, 1700000000.3, 0.2, 0.25],
    [1700000000000.1, 1700000000000.3, 0.2, 0.25],
  ]) {
    const diagram = clone(small);
    diagram.spans = [{ id: 'job', name: 'Nightly job', start, end, duration }];
    const result = run(diagram);
    assert.equal(result.status, 0, result.stderr);
    const wrong = clone(diagram);
    wrong.spans[0].duration = wrongDuration;
    assert.throws(() => compileWaterfall(wrong, { qualityProfile: 'standard' }), /disagree/);
  }

  // 1e16 and 1e16 + 2 are adjacent binary64 values, so end - start is exactly
  // the recorded duration and the epoch-sized pair stays valid.
  const agreeing = clone(small);
  agreeing.spans = [{ id: 'job', name: 'Nightly job', start: 1e16, end: 1e16 + 2, duration: 2 }];
  const layout = compileWaterfall(agreeing, { qualityProfile: 'standard' }).buildLayoutReport();
  assert.equal(layout.wall, 2);
  assert.equal(layout.rows[0].label, '2 ms');

  // end - start is 0 while the duration records 2 ms: the magnitude-scaled
  // window must not absorb that contradiction into a zero-length bar.
  assert.throws(() => check({ start: 1e16, end: 1e16, duration: 2 }), /disagree/);
});

test('waterfall: services past the five colours share a legend entry instead of a duplicated colour', () => {
  const services = ['gateway', 'auth', 'cart', 'pricing', 'tax', 'inventory', 'postgres'];
  const diagram = clone(small);
  diagram.spans = [
    { id: 'root', name: 'POST /checkout', service: services[0], start: 0, duration: 700 },
    ...services.slice(1).map((service, index) => ({ id: `s${index}`, name: `${service} call`, service, parent: 'root', start: index * 100, duration: 80 })),
  ];
  const result = run(diagram);
  assert.equal(result.status, 0, result.stderr);
  const html = fs.readFileSync(result.output, 'utf8');
  const labels = [...html.matchAll(/data-legend-semantic-kind="service:[^"]*"[\s\S]*?<text[^>]*>([^<]+)<\/text>/g)].map((match) => match[1]);
  assert.equal(labels.length, 5, labels.join(' | '));
  assert.ok(labels.includes('gateway · inventory'), labels.join(' | '));
  assert.ok(labels.includes('auth · postgres'), labels.join(' | '));
  assert.ok(labels.includes('cart'), labels.join(' | '));
});

test('waterfall: the default axis preserves a wide service legend in a standard trace', () => {
  const diagram = {
    schema_version: 1,
    diagram_type: 'waterfall',
    meta: { title: 'Many services', evidence: 'illustrative', quality_profile: 'standard' },
    spans: Array.from({ length: 100 }, (_, index) => ({
      id: `s${index}`,
      name: index === 0 ? 'Downstream service operation '.repeat(5).trim() : 'Operation',
      service: `backend-service-${String(index % 50).padStart(5, '0')}`,
      start: 0,
      duration: 1_000_000_000,
    })),
  };
  const result = run(diagram);
  assert.equal(result.status, 0, result.stderr);
  const html = fs.readFileSync(result.output, 'utf8');
  assert.equal([...html.matchAll(/data-legend-semantic-kind="service:/g)].length, 5);
  const { axis } = layoutOf(diagram);
  assert.equal(axis.x1 - axis.x0, 760);
});

function nestedTrace() {
  const diagram = clone(small);
  delete diagram.layout;
  diagram.spans = Array.from({ length: 45 }, (_, i) => ({ id: `s${i}`, name: 'Nested service operation', start: 0, duration: 1_000_000_000, ...(i ? { parent: `s${i - 1}` } : {}) }));
  return diagram;
}

test('waterfall: wide-reader deep names retain proportional timing and default axis', () => {
  const diagram = nestedTrace();
  const automatic = layoutOf(diagram);
  assert.ok(automatic.axis.x1 - automatic.axis.x0 >= 420);
  assert.ok(automatic.rows.every((row) => row.x0 === automatic.axis.x0 && row.x1 === automatic.axis.x1 && row.label === '1,000,000,000 ms'));
  diagram.layout = { width: 760 };
  const explicit = layoutOf(diagram);
  assert.equal(explicit.axis.x1 - explicit.axis.x0, 760);
  assert.equal(explicit.viewBox[0], automatic.viewBox[0]);
});

test('waterfall: a service legend makes a deeply nested trace use the legacy desktop budget', () => {
  const diagram = nestedTrace();
  diagram.spans.forEach((span, index) => { span.service = index % 2 ? 'api' : 'worker'; });
  const result = run(diagram);
  assert.equal(result.status, 0, result.stderr);
  const receipt = checkRenderOutputHtml(fs.readFileSync(result.output, 'utf8'));
  assert.equal(receipt.composition.desktopReadability.budgetBasis, 'legacy-930');
  assert.equal(receipt.composition.desktopReadability.hardFloorMet, true);
  const { axis } = layoutOf(diagram);
  assert.ok(axis.x1 - axis.x0 >= 420);
  const explicit = run({ ...diagram, layout: { width: 760 } });
  assert.equal(explicit.status, 0, explicit.stderr);
  const original = checkRenderOutputHtml(fs.readFileSync(explicit.output, 'utf8'));
  assert.equal(original.composition.desktopReadability.hardFloorMet, false);
});

test('waterfall: a tall diagram with a wide name passes the desktop text floor', () => {
  const diagram = clone(small);
  delete diagram.layout;
  diagram.spans = Array.from({ length: 100 }, (_, i) => ({ id: `s${i}`, name: i ? 'Operation' : 'Nested service operation '.repeat(6), start: 0, duration: 1000 }));
  diagram.spans.push({ id: 'short', name: 'Short operation', start: 500, duration: 0.01 });
  const report = layoutOf(diagram);
  const short = report.rows.find((row) => row.id === 'short');
  assert.equal(short.label, '0.01 ms');
  assert.ok(Math.abs(short.x0 - (report.axis.x0 + 500 * report.pxPerUnit)) < 0.01);
  assert.ok(report.ticks.length >= 2);
  const result = run(diagram);
  assert.equal(result.status, 0, result.stderr);
  const receipt = checkRenderOutputHtml(fs.readFileSync(result.output, 'utf8'));
  assert.equal(receipt.composition.desktopReadability.budgetBasis, 'legacy-930');
  assert.equal(receipt.composition.desktopReadability.hardFloorMet, true);
  diagram.layout = { width: 760 };
  const explicit = run(diagram);
  assert.equal(explicit.status, 0, explicit.stderr);
  const original = checkRenderOutputHtml(fs.readFileSync(explicit.output, 'utf8'));
  assert.equal(original.composition.desktopReadability.hardFloorMet, false);
});

test('waterfall: widen a service legend while preserving its full service identifiers', (t) => {
  const validate = axisShowcase(t, 'waterfall', renderer, compileWaterfall);
  const services = [
    'production-edge-order-management-admission-gateway', 'auth', 'pricing', 'inventory', 'orders',
    'production-regional-order-store-and-event-ledger',
  ];
  const diagram = {
    meta: { evidence: 'measured' },
    layout: { width: 360 },
    spans: services.map((service, index) => ({
      id: `order-${index}`, name: 'Process order', service, start: index * 60, duration: 80,
    })),
  };
  const diagnostic = failedDiagnostic(validate(diagram), 'legend/label-too-wide');
  assert.equal(diagnostic.subject.path, '/spans/0/service');
  assert.deepEqual(diagnostic.evidence.sourcePaths, ['/spans/0/service', '/spans/5/service']);
  const repair = diagnostic.evidence.verifiedRepair;
  const initialWidth = suggestedAxisWidth(diagnostic);
  assert.ok(initialWidth > diagram.layout.width);
  assert.deepEqual(repair, {
    kind: 'optional-layout-width', scope: 'complete-waterfall-compile',
    changes: [{ op: 'replace', path: '/layout/width', value: initialWidth }],
  });
  applyRepairChanges(diagram, repair.changes);
  assert.equal(validate(diagram).ok, true);
  delete diagram.layout;
  diagram.spans[0].service = 'W'.repeat(70);
  const automatic = failedDiagnostic(validate(diagram), 'legend/label-too-wide');
  assert.equal(automatic.subject.path, '/spans/0/service');
  assert.equal(automatic.evidence.verifiedRepair?.kind, 'optional-layout-width');
  const width = suggestedAxisWidth(automatic);
  assert.deepEqual(automatic.evidence.verifiedRepair.changes, [{ op: 'add', path: '/layout', value: { width } }]);
  applyRepairChanges(diagram, automatic.evidence.verifiedRepair.changes);
  assert.equal(validate(diagram).ok, true);
});

test('waterfall: an unreadably wide 40-service legend can be hidden only when no status or change key is present', (t) => {
  const validate = axisShowcase(t, 'waterfall', renderer, compileWaterfall);
  const diagram = {
    meta: { evidence: 'measured' },
    layout: { width: 360 },
    spans: Array.from({ length: 40 }, (_, index) => ({
      id: `s${index}`, name: 'request', start: index * 10, duration: 15,
      service: `production-fulfillment-inventory-reconciliation-worker-${String(index).padStart(2, '0')}`,
    })),
  };
  for (const [legend, change] of [
    [undefined, { op: 'add', path: '/meta/legend', value: { mode: 'hidden' } }],
    [{}, { op: 'add', path: '/meta/legend/mode', value: 'hidden' }],
    [{ mode: 'auto' }, { op: 'replace', path: '/meta/legend/mode', value: 'hidden' }],
  ]) {
    const candidate = { ...structuredClone(diagram), meta: { ...diagram.meta, legend } };
    const issue = failedDiagnostic(validate(candidate), 'legend/label-too-wide');
    const { minimumLegendWidthPx, candidateAxisWidthPx, verifiedRepair } = issue.evidence;
    assert.ok(minimumLegendWidthPx > candidateAxisWidthPx, JSON.stringify(issue.evidence));
    assert.ok(minimumLegendWidthPx > 1600, JSON.stringify(issue.evidence));
    assert.equal(issue.subject.path, '/spans/0/service');
    assert.match(issue.supportedFixes.join('\n'), /Set \/meta\/legend\/mode to "hidden" if a visible color key is optional/);
    assert.deepEqual(verifiedRepair, { kind: 'optional-hidden-legend', scope: 'complete-waterfall-compile', changes: [change] });
    applyRepairChanges(candidate, verifiedRepair.changes);
    assert.equal(validate(candidate).ok, true);
  }
  for (const extra of [{ status: 'error' }, { change: 'modified' }]) {
    const mixed = structuredClone(diagram);
    Object.assign(mixed.spans[1], extra);
    const issue = failedDiagnostic(validate(mixed), 'legend/label-too-wide');
    assert.equal(issue.evidence.verifiedRepair, undefined);
    assert.doesNotMatch(issue.supportedFixes.join('\n'), /Set \/meta\/legend\/mode to "hidden"/);
  }
});

test('waterfall: duration labels help the full change legend fit a readable axis', (t) => {
  const validate = axisShowcase(t, 'waterfall', renderer, compileWaterfall);
  const key = 'legend.change.modified';
  const translation = 'Modified after the trace capture.'.repeat(10);
  const diagram = {
    schema_version: 1,
    diagram_type: 'waterfall',
    meta: {
      title: 'Change legend', evidence: 'measured', quality_profile: 'showcase', locale: 'en',
      translations: { [key]: translation },
    },
    layout: { width: 360 },
    spans: [{ id: 'request', name: '同步資料', start: 0, duration: 12345678, change: 'modified' }],
  };
  const issue = failedDiagnostic(validate(diagram), 'legend/label-too-wide');
  const minimumWidth = suggestedAxisWidth(issue);
  diagram.layout.width = minimumWidth - 1;
  failedDiagnostic(validate(diagram), 'legend/label-too-wide');

  diagram.layout.width = minimumWidth;
  const repaired = validate(diagram);
  assert.ok(repaired.ok, JSON.stringify(repaired.diagnostics));
  const rendered = run(diagram);
  assert.equal(rendered.status, 0, rendered.stderr);
  const html = fs.readFileSync(rendered.output, 'utf8');
  const label = html.match(/data-legend-semantic-kind="change-modified"[\s\S]*?<text[^>]*>([^<]+)<\/text>/)?.[1];
  assert.equal(label, translation);
});

test('waterfall: a 51-span legend can widen into the wide Reader without shortening translations', (t) => {
  const validate = axisShowcase(t, 'waterfall', renderer, compileWaterfall);
  const diagram = {
    meta: { evidence: 'measured', locale: 'zh-TW', translations: {
      'legend.waterfall.error': '資料欄位與同步規則正式移轉',
      'legend.waterfall.cancelled': '取消同步與查詢資料的服務並重新安排處理'.repeat(6) + '（備份服務）',
    } },
    layout: { width: 360 },
    spans: Array.from({ length: 51 }, (_, index) => ({
      id: `span-${index}`, name: '同步資料', start: index * 60, duration: 80,
      status: index ? 'cancelled' : 'error',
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

test('waterfall: standard legend repairs do not suggest a width that overflows the time scale', t => {
  const validate = axisShowcase(t, 'waterfall', renderer, compileWaterfall);
  const diagram = {
    meta: { evidence: 'measured' },
    layout: { width: 360 },
    spans: [
      { id: 'request', name: 'Request', start: 0, duration: 3e-306, service: 'W'.repeat(94) },
      { id: 'lookup', name: 'Lookup', start: 0, duration: 3e-306, service: 'cache' },
    ],
  };
  const legend = failedDiagnostic(validate(diagram, 'standard'), 'legend/label-too-wide');
  assert.ok(legend.supportedFixes.every(fix => !fix.startsWith('Set /layout/width')), JSON.stringify(legend));
  assert.ok(legend.supportedFixes.some(fix => fix.startsWith('Set /meta/legend/mode to "hidden"')), JSON.stringify(legend));
  diagram.meta.legend = { mode: 'hidden' };
  const repaired = validate(diagram, 'standard');
  assert.ok(repaired.ok, JSON.stringify(repaired.diagnostics));

  delete diagram.meta.legend;
  diagram.spans[0].service = 'W'.repeat(93);
  const narrowerLegend = failedDiagnostic(validate(diagram, 'standard'), 'legend/label-too-wide');
  diagram.layout.width = suggestedAxisWidth(narrowerLegend);
  const widened = validate(diagram, 'standard');
  assert.ok(widened.ok, JSON.stringify(widened.diagnostics));
});

test('waterfall: standard validation offers to hide a wide legend when the hidden layout is finite', t => {
  const validate = axisShowcase(t, 'waterfall', renderer, compileWaterfall);
  const diagram = {
    meta: { evidence: 'measured' },
    layout: { width: 360 },
    spans: [
      { id: 'request', name: 'W'.repeat(350), start: 0, duration: 3e-306, service: 'W'.repeat(700) },
      { id: 'lookup', name: 'Lookup', start: 0, duration: 3e-306, service: 'cache' },
    ],
  };
  const issue = failedDiagnostic(validate(diagram, 'standard'), 'legend/label-too-wide');
  assert.ok(issue.supportedFixes.some(fix => fix.startsWith('Set /meta/legend/mode to "hidden" ')));
  diagram.meta.legend = { mode: 'hidden' };
  const repaired = validate(diagram, 'standard');
  assert.ok(repaired.ok, JSON.stringify(repaired.diagnostics));
});

test('waterfall: an unreadably wide change legend points to its authored translation', (t) => {
  const validate = axisShowcase(t, 'waterfall', renderer, compileWaterfall);
  const key = 'legend.change.modified';
  const diagram = {
    meta: { evidence: 'measured', locale: 'zh-TW', translations: { [key]: '更新資料同步與備份流程'.repeat(30) } },
    layout: { width: 360 },
    spans: [{ id: 'request', name: '同步資料', start: 0, duration: 80, change: 'modified' }],
  };
  const issue = failedDiagnostic(validate(diagram), 'legend/label-too-wide');
  assert.equal(issue.subject.path, `/meta/translations/${key}`);
  assert.equal(issue.evidence.verifiedRepair, undefined);
  assert.match(issue.supportedFixes.join(' '), /^Shorten \/meta\/translations\/legend\.change\.modified\b/);
  const standard = failedDiagnostic(validate(diagram, 'standard'), 'legend/label-too-wide');
  assert.equal(validate({ ...diagram, layout: { width: suggestedAxisWidth(standard) } }, 'standard').ok, true);
  diagram.meta.translations[key] = '更新同步流程';
  const repaired = validate(diagram);
  assert.equal(repaired.ok, true, JSON.stringify(repaired.diagnostics));
});
