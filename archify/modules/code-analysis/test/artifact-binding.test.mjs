import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { documentDigest } from '../lib/snapshot.mjs';
import { analyzeRepository, renderAnalysisSnapshot } from '../overlay/page.mjs';

const cli = fileURLToPath(new URL('../../../bin/archify.mjs', import.meta.url));
const complex = 'export function score(value) {\n'
  + Array.from({ length: 20 }, (_, i) => `  if (value === ${i}) return ${i};\n`).join('')
  + '  return -1;\n}\n';
const simple = 'export function score(value) { return value; }\n';
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const write = (file, document) => fs.writeFileSync(file, JSON.stringify(document));

function withSource(run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-artifact-binding-'));
  try {
    const root = path.join(dir, 'source');
    fs.mkdirSync(root);
    const source = path.join(root, 'main.mjs');
    fs.writeFileSync(source, complex);
    run({ dir, root, source });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function command(...args) {
  const result = spawnSync(process.execPath, [cli, 'code-analysis', ...args], {
    encoding: 'utf8', env: { ...process.env, ARCHIFY_UPDATE_CHECK_DISABLED: '1' },
  });
  assert.ifError(result.error);
  assert.ok(result.stdout, result.stderr);
  return { status: result.status, output: JSON.parse(result.stdout) };
}

function success(result) {
  assert.equal(result.status, 0, JSON.stringify(result.output));
  return result.output;
}

function failure(result, code) {
  assert.equal(result.status, 2, JSON.stringify(result.output));
  assert.equal(result.output.diagnostics[0].code, code);
}

function capture(root, dir, ...options) {
  success(command('check', root, '--language', 'ts', '--out', dir, '--fail-on', 'never', ...options, '--json'));
  return read(path.join(dir, 'findings.json'));
}

test('task exports only the acceptance bound to its current findings', () => withSource(({ dir, root, source }) => {
  const original = path.join(dir, 'original');
  const first = capture(root, original);
  const id = first.diagnostics.find(item => item.code === 'complexity/function').id;
  const baseline = path.join(dir, 'baseline.json');
  success(command('check', root, '--language', 'ts', '--baseline', baseline, '--accept', id, '--reason', 'Intentional dispatch table', '--json'));
  capture(root, original, '--baseline', baseline);
  const review = read(path.join(original, 'review.json'));
  assert.equal(review.findingsSha256, documentDigest(first));
  const task = (input, ...options) => command('task', input, '--finding', id, '--root', root, '--require-valid', '--format', 'json', ...options);
  const accepted = success(task(original));
  assert.equal(accepted.evidence.status, 'valid');
  assert.equal(accepted.findings[0].review.status, 'accepted');

  fs.writeFileSync(source, complex.replace('return -1;', 'return -2;'));
  const revised = path.join(dir, 'revised');
  const second = capture(root, revised);
  assert.notEqual(second.repository.snapshotId, first.repository.snapshotId);
  assert.ok(second.diagnostics.some(item => item.id === id), 'the finding ID survived the source revision');
  const savedReview = path.join(revised, 'review.json');
  write(savedReview, review);
  failure(task(revised, '--json'), 'review/analysis-mismatch');

  delete review.findingsSha256;
  write(savedReview, review);
  const legacy = success(task(revised));
  assert.equal(legacy.evidence.status, 'valid');
  assert.equal(legacy.findings[0].review, undefined);
}));

test('verify-change rejects foreign, edited and malformed raw facts', () => withSource(({ dir, root, source }) => {
  const before = path.join(dir, 'analysis.previous');
  const first = capture(root, before);
  const id = first.diagnostics.find(item => item.code === 'complexity/function').id;
  const task = path.join(dir, 'task.json');
  success(command('task', before, '--finding', id, '--format', 'json', '--out', task, '--json'));
  fs.writeFileSync(source, simple);
  const after = path.join(dir, 'analysis');
  capture(root, after);
  // These direct check captures stand in for a pair from the same owned session.
  const owner = { identity: 'a'.repeat(64) };
  for (const captureDir of [before, after]) write(path.join(captureDir, 'verification-owner.json'), owner);
  const verify = () => command('verify-change', after, '--task', task);
  const matched = success(verify());
  assert.equal(matched.analysis.selected[0].outcome, 'not-detected');

  const rawFacts = path.join(after, 'raw-facts.json');
  const current = read(rawFacts);
  fs.copyFileSync(path.join(before, 'raw-facts.json'), rawFacts);
  failure(verify(), 'verification/snapshot-mismatch');

  current.files[0].sourceText += '// edited after capture\n';
  write(rawFacts, current);
  failure(verify(), 'verification/snapshot-mismatch');
  failure(command('task', after, '--finding', id, '--json'), 'task/snapshot-mismatch');

  write(rawFacts, { ...current, files: null });
  failure(verify(), 'verification/facts-invalid');
  fs.writeFileSync(rawFacts, '{');
  failure(verify(), 'verification/facts-invalid');
}));

test('task requires snapshot IDs in the saved findings and raw facts', () => withSource(({ dir, root }) => {
  const analysis = path.join(dir, 'analysis');
  const findings = capture(root, analysis);
  const id = findings.diagnostics.find(item => item.code === 'complexity/function').id;
  const task = () => command('task', analysis, '--finding', id, '--root', root, '--require-valid', '--json');
  success(task());
  // The optional review cannot substitute for checking the source capture.
  fs.unlinkSync(path.join(analysis, 'review.json'));
  for (const name of ['findings.json', 'raw-facts.json']) {
    const file = path.join(analysis, name);
    const artifact = read(file);
    delete artifact.repository.snapshotId;
    write(file, artifact);
  }
  failure(task(), 'task/snapshot-mismatch');
}));

test('renderAnalysisSnapshot rejects mixed findings and view context with either finding count', () => withSource(({ dir, root, source }) => {
  const before = path.join(dir, 'before');
  const after = path.join(dir, 'after');
  analyzeRepository({ root, language: 'ts', out: before, locale: 'en' });
  fs.writeFileSync(source, simple);
  analyzeRepository({ root, language: 'ts', out: after, locale: 'zh-CN' });
  const view = input => renderAnalysisSnapshot({ dir: input, root, review: read(path.join(input, 'review.json')) });
  const findingsFile = input => path.join(input, 'findings.json');
  const contextFile = input => path.join(input, 'view-context.json');
  const nonempty = read(findingsFile(before));
  const empty = read(findingsFile(after));
  assert.ok(nonempty.diagnostics.length);
  assert.equal(empty.diagnostics.length, 0);
  assert.match(view(after).html, /<html lang="zh-CN"/);

  for (const [input, original, foreign] of [[before, nonempty, empty], [after, empty, nonempty]]) {
    write(findingsFile(input), foreign);
    assert.throws(() => view(input), error => error.diagnostics?.[0]?.code === 'overlay/snapshot-mismatch');
    write(findingsFile(input), original);
  }

  const currentContext = read(contextFile(after));
  const foreignContext = read(contextFile(before));
  assert.equal(currentContext.inputs.findingsSha256, documentDigest(empty));
  assert.equal(currentContext.inputs.graphSha256, documentDigest(read(path.join(after, 'module-graph.json'))));
  write(contextFile(after), foreignContext);
  assert.throws(() => view(after), error => error.diagnostics?.[0]?.code === 'overlay/context-mismatch');

  delete currentContext.inputs;
  write(contextFile(after), currentContext);
  assert.match(view(after).html, /<html lang="zh-CN"/);
}));
