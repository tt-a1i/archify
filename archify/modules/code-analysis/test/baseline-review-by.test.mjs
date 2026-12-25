// Optional review dates on baseline acceptances (reviewBy, accepted-due,
// --fail-on-due, --as-of): an "accepted for now" finding comes back for review
// once its date has passed, without changing finding ids or evidence digests.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { acceptFinding, baselineFrom, isOpen, reviewFindings, validateBaseline } from '../lib/review.mjs';
import { buildOverview } from '../overlay/overview.mjs';
import { parseCheckArgs } from '../bin/check.mjs';
import { DiagnosticError } from '../extract/shared/diagnostics.mjs';

const CHECK = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'check.mjs');
const digest = (c) => c.repeat(64);
const finding = (id, severity, sha) => ({ id, code: 'coupling/hub', severity, dimension: 'coupling', subject: { module: id }, evidence: {}, evidenceDigest: { files: ['a.py'], sha256: sha } });
const A = finding('COUP-aaaaaaaaaaaa', 'warning', digest('1'));
const B = finding('COUP-bbbbbbbbbbbb', 'warning', digest('2'));
const entry = (f, extra = {}) => ({ id: f.id, code: f.code, reason: 'split after the 2.0 release', sha256: f.evidenceDigest.sha256, ...extra });
const diagnosticCode = (fn) => {
  try { fn(); } catch (error) {
    assert.ok(error instanceof DiagnosticError, error.message);
    return error.diagnostics[0].code;
  }
  return null;
};

test('schema: reviewBy is optional and must name a real calendar date', () => {
  validateBaseline({ schema_version: 1, accepted: [entry(A)] });
  validateBaseline({ schema_version: 1, accepted: [entry(A, { reviewBy: '2026-06-30' })] });
  validateBaseline({ schema_version: 1, accepted: [entry(A, { reviewBy: '2028-02-29' })] });
  for (const reviewBy of ['2026-02-30', '2027-02-29', '2026-13-01', '2026-00-10', '2026-6-30', '2026-06-30T00:00Z', '', 20260630]) {
    const doc = { schema_version: 1, accepted: [entry(A, { reviewBy })] };
    assert.equal(diagnosticCode(() => validateBaseline(doc)), 'baseline/invalid', JSON.stringify(reviewBy));
  }
});

test('review: a passed reviewBy makes an unchanged acceptance due, on the recorded reference day', () => {
  const baseline = { schema_version: 1, accepted: [entry(A, { reviewBy: '2026-06-30' }), entry(B, { reviewBy: '2026-07-01' })] };
  const before = reviewFindings([A, B], { baseline, asOf: '2026-06-30' });
  assert.equal(before.findings[A.id].status, 'accepted', 'not due on the review date itself');
  assert.equal(before.findings[B.id].status, 'accepted');
  assert.equal(before.baseline.asOf, '2026-06-30');
  assert.deepEqual(before.baseline.due, []);

  const after = reviewFindings([A, B], { baseline, asOf: '2026-07-01' });
  assert.deepEqual(after.findings[A.id], { status: 'accepted-due', reason: 'split after the 2.0 release', reviewBy: '2026-06-30' });
  assert.equal(after.findings[B.id].status, 'accepted');
  assert.deepEqual(after.baseline.due, [A.id]);
  assert.deepEqual(after.baseline.accepted, [B.id]);
  assert.equal(after.baseline.asOf, '2026-07-01');
});

test('review: changed evidence outranks a passed date', () => {
  const baseline = { schema_version: 1, accepted: [entry(A, { sha256: digest('9'), reviewBy: '2020-01-01' })] };
  const r = reviewFindings([A], { baseline, asOf: '2026-07-01' });
  assert.equal(r.findings[A.id].status, 'accepted-changed');
  assert.deepEqual(r.baseline.due, []);
  assert.deepEqual(r.baseline.changed, [A.id]);
});

test('review: baselines without dates review exactly as before', () => {
  const baseline = { schema_version: 1, accepted: [entry(A)] };
  const r = reviewFindings([A, B], { baseline, asOf: '2099-01-01' });
  assert.deepEqual(r.findings[A.id], { status: 'accepted', reason: 'split after the 2.0 release' });
  assert.equal('asOf' in r.baseline, false, 'no reference day is recorded when no entry carries a date');
  assert.deepEqual(r.baseline.due, []);
});

test('review: the reference day defaults to today in UTC and must be a real date', () => {
  const baseline = { schema_version: 1, accepted: [entry(A, { reviewBy: '2000-01-01' })] };
  // Sample the clock on both sides so a run across UTC midnight still passes.
  const before = new Date().toISOString().slice(0, 10);
  const r = reviewFindings([A], { baseline });
  const after = new Date().toISOString().slice(0, 10);
  assert.ok([before, after].includes(r.baseline.asOf), `${r.baseline.asOf} is the UTC day of the run`);
  assert.equal(r.findings[A.id].status, 'accepted-due');
  assert.equal(diagnosticCode(() => reviewFindings([A], { baseline, asOf: '2026-02-30' })), 'review/as-of-invalid');
});

test('review: reviewBy leaves finding ids, evidence digests and the comparison untouched', () => {
  const previous = { repository: { snapshotId: 'prev' }, diagnostics: [A, B] };
  const plain = reviewFindings([A, B], { previous, baseline: { schema_version: 1, accepted: [entry(A)] }, asOf: '2026-07-01' });
  const dated = reviewFindings([A, B], { previous, baseline: { schema_version: 1, accepted: [entry(A, { reviewBy: '2026-06-30' })] }, asOf: '2026-07-01' });
  assert.deepEqual(dated.comparison, plain.comparison);
  assert.deepEqual(Object.keys(dated.findings), Object.keys(plain.findings));
  assert.equal(dated.findings[A.id].since, plain.findings[A.id].since);
  const accepted = acceptFinding(A, { reason: 'later', reviewBy: '2026-06-30' }).accepted[0];
  assert.deepEqual(accepted, { id: A.id, code: A.code, reason: 'later', sha256: A.evidenceDigest.sha256, reviewBy: '2026-06-30' });
});

test('gate: a due acceptance stays out of the gate unless the run opts in', () => {
  const r = reviewFindings([A], { baseline: { schema_version: 1, accepted: [entry(A, { reviewBy: '2026-06-30' })] }, asOf: '2026-07-01' });
  assert.equal(isOpen(r, A.id), false);
  assert.equal(isOpen(r, A.id, { failOnDue: true }), true);
  const overview = buildOverview({ findings: [{ ...A, review: r.findings[A.id] }], graph: { modules: [] }, run: { review: r }, diagram: false });
  assert.equal(overview.counts.warning, 1, 'a due acceptance is shown again for review, like changed evidence');
  assert.deepEqual(overview.review.baseline.due, [A.id]);
  assert.equal(overview.review.baseline.asOf, '2026-07-01');
});

test('baseline writers: dates are kept, set on new entries and validated', () => {
  const existing = { schema_version: 1, accepted: [entry(A, { reviewBy: '2026-06-30' })] };
  const doc = baselineFrom([A, B], { existing, reason: 'adopted', reviewBy: '2027-01-15' });
  assert.equal(doc.accepted.find((e) => e.id === A.id).reviewBy, '2026-06-30', 'an existing date is kept, like its reason');
  assert.equal(doc.accepted.find((e) => e.id === B.id).reviewBy, '2027-01-15');
  assert.equal(baselineFrom([B], { reason: 'adopted' }).accepted[0].reviewBy, undefined);

  const again = acceptFinding(A, { existing, reason: 'reviewed again' });
  assert.equal(again.accepted[0].reviewBy, undefined, 'accepting again is a new decision with its own date');
  assert.equal(acceptFinding(A, { existing, reason: 'r', reviewBy: '2027-03-01' }).accepted[0].reviewBy, '2027-03-01');
  assert.equal(diagnosticCode(() => acceptFinding(A, { reason: 'r', reviewBy: '2026-02-30' })), 'baseline/review-by-invalid');
  assert.equal(diagnosticCode(() => baselineFrom([A], { reason: 'r', reviewBy: '30/06/2026' })), 'baseline/review-by-invalid');
});

test('check arguments: dates are real calendar dates and --review-by needs a baseline action', () => {
  const usage = (argv) => diagnosticCode(() => parseCheckArgs(argv));
  assert.equal(usage(['.', '--as-of', '2026-02-30']), 'cli/usage');
  assert.equal(usage(['.', '--baseline', 'b.json', '--accept', A.id, '--reason', 'r', '--review-by', '2026-02-30']), 'cli/usage');
  assert.equal(usage(['.', '--baseline', 'b.json', '--review-by', '2026-06-30']), 'cli/usage');
  const { options } = parseCheckArgs(['.', '--baseline', 'b.json', '--accept', A.id, '--reason', 'r', '--review-by', '2028-02-29', '--as-of', '2026-07-01', '--fail-on-due']);
  assert.equal(options['--review-by'], '2028-02-29');
  assert.equal(options['--as-of'], '2026-07-01');
  assert.equal(options['--fail-on-due'], true);
});

function pyTree() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-review-by-'));
  fs.mkdirSync(path.join(dir, 'app'));
  fs.writeFileSync(path.join(dir, 'app/__init__.py'), '');
  fs.writeFileSync(path.join(dir, 'app/a.py'), 'from app import b\n\ndef fa():\n    return b.fb()\n');
  fs.writeFileSync(path.join(dir, 'app/b.py'), 'from app import a\n\ndef fb():\n    return 1\n');
  return dir;
}
const check = (args, cwd) => {
  const r = spawnSync(process.execPath, [CHECK, ...args], { cwd, encoding: 'utf8' });
  return { code: r.status, out: r.stdout, err: r.stderr, json: args.includes('--json') && r.stdout ? JSON.parse(r.stdout) : null };
};

test('check: a due acceptance is reported, fails only with --fail-on-due, and the day is recorded', () => {
  const dir = pyTree();
  try {
    const scoped = ['.', '--language', 'py', '--baseline', 'baseline.json'];
    const written = check([...scoped, '--update-baseline', '--reason', 'known cycle; split after 2.0', '--review-by', '2026-06-30'], dir);
    assert.equal(written.code, 0, written.err);
    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'baseline.json'), 'utf8'));
    assert.ok(saved.accepted.length && saved.accepted.every((e) => e.reviewBy === '2026-06-30'));
    const id = saved.accepted[0].id;

    const early = check([...scoped, '--as-of', '2026-06-30', '--json'], dir);
    assert.equal(early.code, 0);
    assert.equal(early.json.review.baseline.due, 0);

    const late = check([...scoped, '--as-of', '2026-07-01', '--out', 'out', '--json'], dir);
    assert.equal(late.code, 0, 'a date rollover alone does not fail the run');
    assert.equal(late.json.review.baseline.due, saved.accepted.length);
    assert.equal(late.json.review.baseline.asOf, '2026-07-01');
    assert.equal(late.json.gate.failOnDue, false);
    assert.deepEqual(late.json.dueBaseline.map((d) => [d.id, d.reviewBy, d.reason]).find(([dueId]) => dueId === id), [id, '2026-06-30', 'known cycle; split after 2.0']);
    const review = JSON.parse(fs.readFileSync(path.join(dir, 'out', 'review.json'), 'utf8'));
    assert.equal(review.baseline.asOf, '2026-07-01');
    assert.equal(review.findings[id].status, 'accepted-due');

    const text = check([...scoped, '--as-of', '2026-07-01'], dir).out;
    assert.match(text, /\d+ due for review \(as of 2026-07-01\)/);
    assert.match(text, new RegExp(`review due: ${id} \\(coupling/import-cycle\\) review by 2026-06-30`));
    assert.match(text, /pass --fail-on-due to enforce the dates/);

    const enforced = check([...scoped, '--as-of', '2026-07-01', '--fail-on-due', '--json'], dir);
    assert.equal(enforced.code, 1);
    assert.ok(enforced.json.gate.failing.some((f) => f.id === id));

    const accepted = check([...scoped, '--accept', id, '--reason', 'reviewed; still waiting on 2.0', '--review-by', '2026-12-31'], dir);
    assert.equal(accepted.code, 0, accepted.err);
    assert.equal(check([...scoped, '--as-of', '2026-07-01', '--fail-on-due', '--json'], dir).json.gate.failing.some((f) => f.id === id), false, 'a new date closes the review');

    const bad = check([...scoped, '--as-of', '2026-02-30', '--json'], dir);
    assert.equal(bad.code, 2);
    assert.match(bad.err + bad.out, /real calendar date/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
