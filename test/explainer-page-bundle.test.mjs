import { runCliInProcess } from './helpers/cli.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { scanHtml } from '../archify/explainer/check.mjs';
import { unpackPageBundle } from '../archify/explainer/page-bundle.mjs';

// #1426: a repository file cited several times is embedded once in the page, and every
// citation is still verified against the bytes it names.
const run = args => runCliInProcess(args, { maxBuffer: 64 * 1024 * 1024, env: { ...process.env, ARCHIFY_UPDATE_CHECK_DISABLED: '1' } });
const payloadPattern = /(<script type="application\/json" id="archify-explainer-prepared">)([\s\S]*?)(<\/script>)/;
const rawPayload = file => JSON.parse(scanHtml(fs.readFileSync(file, 'utf8')).scripts.find(s => s.attrs.id === 'archify-explainer-prepared').text);
// An edited copy has no delivery sidecar, so the check judges the page content alone.
const writePayload = (file, payload) => {
  const edited = path.join(path.dirname(file), 'edited.html');
  fs.writeFileSync(edited, fs.readFileSync(file, 'utf8').replace(payloadPattern, (_, open, _text, close) => open + JSON.stringify(payload) + close));
  return edited;
};
const check = (file, ...options) => run(['check', file, '--json', ...options]);
const count = (text, needle) => text.split(needle).length - 1;

async function citedTwiceAndOnce(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-explainer-page-bundle-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const git = (...args) => { const result = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' }); assert.equal(result.status, 0, result.stderr); return result.stdout.trim(); };
  git('init'); git('config', 'user.name', 'Explainer Test'); git('config', 'user.email', 'explainer@example.test'); git('remote', 'add', 'origin', 'https://github.com/example/explainer');
  const shared = Array.from({ length: 40 }, (_, index) => `export const step${index} = ${index} * 2;`).join('\n') + '\n';
  fs.writeFileSync(path.join(dir, 'shared.js'), shared);
  fs.writeFileSync(path.join(dir, 'other.js'), 'export const other = 1;\n');
  git('add', '.'); git('commit', '-m', 'Fixture');
  const doc = { schema_version: 1, diagram_type: 'explainer', meta: { id: 'shared-citations', title: 'Where do the steps live?', locale: 'en', repository: { url: 'https://github.com/example/explainer', revision: git('rev-parse', 'HEAD') } },
    answer: { summary: 'Three excerpts cite one file and one excerpt cites another.' },
    panels: [
      { id: 'first', title: 'Which steps come first?', blocks: [{ id: 'early-code', type: 'code', source: 'early' }, { id: 'middle-code', type: 'code', source: 'middle' }] },
      { id: 'second', title: 'Which steps come last?', blocks: [{ id: 'late-code', type: 'code', source: 'late' }, { id: 'other-code', type: 'code', source: 'other' }] },
    ],
    sources: [
      { id: 'early', title: 'Early steps', path: 'shared.js', lines: [1, 3] },
      { id: 'middle', title: 'Middle steps', path: 'shared.js', lines: [18, 20] },
      { id: 'late', title: 'Late steps', path: 'shared.js', lines: [38, 40] },
      { id: 'other', title: 'Other value', path: 'other.js', lines: [1, 1] },
    ] };
  const input = path.join(dir, 'author.json'), artifact = path.join(dir, 'page.html');
  fs.writeFileSync(input, JSON.stringify(doc, null, 2) + '\n');
  const delivered = await run(['deliver', 'explainer', input, artifact, '--repo-root', dir, '--json']);
  assert.equal(delivered.status, 0, delivered.stdout + delivered.stderr);
  return { dir, doc, artifact, sharedBase64: Buffer.from(shared).toString('base64'), shared };
}

test('each cited excerpt is embedded once and every citation still verifies (#1426)', async t => {
  const { artifact, sharedBase64, shared } = await citedTwiceAndOnce(t);
  const html = fs.readFileSync(artifact, 'utf8');
  const excerptBase64 = (start, end) => Buffer.from(shared.split('\n').slice(start - 1, end).join('\n')).toString('base64');
  assert.equal(count(html, sharedBase64), 0, 'the whole shared file must not appear in the page');
  for (const [start, end] of [[1, 3], [18, 20], [38, 40]]) assert.equal(count(html, excerptBase64(start, end)), 1, `the excerpt for lines ${start}-${end} must appear once in the page`);
  const raw = rawPayload(artifact);
  const repository = raw.dependencies.filter(dep => dep.kind === 'repository');
  assert.equal(repository.length, 4, 'each citation keeps its own dependency entry');
  const sharedCitations = repository.filter(dep => dep.id !== 'other');
  assert.ok(sharedCitations.every(dep => typeof dep.contentBase64 === 'string' && dep.contentRef === undefined), 'distinct excerpts stay inline');
  assert.equal(raw.dependencyContents, undefined, 'distinct excerpts are not shared');
  assert.equal(typeof repository.find(dep => dep.id === 'other').contentBase64, 'string', 'a file cited once stays inline');
  const unpacked = unpackPageBundle(raw);
  assert.equal(unpacked.dependencyContents, undefined);
  const expectedExcerpt = { early: excerptBase64(1, 3), middle: excerptBase64(18, 20), late: excerptBase64(38, 40) };
  for (const dep of unpacked.dependencies.filter(entry => ['early', 'middle', 'late'].includes(entry.id))) assert.equal(dep.contentBase64, expectedExcerpt[dep.id]);
  const checked = await check(artifact, '--require-provenance');
  assert.equal(checked.status, 0, checked.stdout + checked.stderr);
});

test('pages that still embed each citation inline keep passing the check (#1426)', async t => {
  const { artifact } = await citedTwiceAndOnce(t);
  const older = unpackPageBundle(rawPayload(artifact));
  assert.ok(older.dependencies.every(dep => typeof dep.contentBase64 === 'string'));
  const checked = await check(writePayload(artifact, older));
  assert.equal(checked.status, 0, checked.stdout + checked.stderr);
});

test('a stored excerpt that no longer matches its citation fails the dependency check (#1426)', async t => {
  const { artifact } = await citedTwiceAndOnce(t);
  const raw = rawPayload(artifact);
  for (const tamper of [
    payload => { payload.dependencies.find(dep => dep.kind === 'repository' && dep.id === 'early').contentBase64 = Buffer.from('replaced bytes\n').toString('base64'); },
    payload => { delete payload.dependencies.find(dep => dep.kind === 'repository' && dep.id === 'early').contentBase64; },
  ]) {
    const payload = structuredClone(raw); tamper(payload);
    const checked = await check(writePayload(artifact, payload));
    assert.notEqual(checked.status, 0, 'a tampered excerpt must not pass');
    const receipt = JSON.parse(checked.stdout);
    assert.ok(receipt.diagnostics.some(d => d.code === 'explainer/dependency-hash' && d.message.includes('repository:early')), 'the tampered citation must be reported');
    for (const id of ['middle', 'late']) assert.ok(!receipt.diagnostics.some(d => d.code === 'explainer/dependency-hash' && d.message.includes(`repository:${id}`)), `an untouched citation ${id} must not be reported`);
    assert.ok(!receipt.diagnostics.some(d => d.code === 'explainer/dependency-hash' && d.message.includes('repository:other')), 'an untouched file must not be reported');
  }
});

test('patching a page keeps each cited excerpt once and the retained citations verify (#1426)', async t => {
  const { dir, doc, artifact, sharedBase64, shared } = await citedTwiceAndOnce(t);
  const replacement = path.join(dir, 'replacement.json'), output = path.join(dir, 'patched.html');
  fs.writeFileSync(replacement, JSON.stringify({ ...doc.panels[1], title: 'Which steps finish the run?' }));
  const patched = await run(['patch', 'explainer', artifact, 'second', replacement, output, '--json']);
  assert.equal(patched.status, 0, patched.stdout + patched.stderr);
  const patchedHtml = fs.readFileSync(output, 'utf8');
  assert.equal(count(patchedHtml, sharedBase64), 0, 'the whole shared file must not appear after patching');
  const excerptBase64 = (start, end) => Buffer.from(shared.split('\n').slice(start - 1, end).join('\n')).toString('base64');
  for (const [start, end] of [[1, 3], [18, 20], [38, 40]]) assert.equal(count(patchedHtml, excerptBase64(start, end)), 1, `the excerpt for lines ${start}-${end} must appear once after patching`);
  const checked = await check(output, '--require-provenance');
  assert.equal(checked.status, 0, checked.stdout + checked.stderr);
});

test('a page without repeated files keeps every citation inline (#1426)', async t => {
  const { dir, doc } = await citedTwiceAndOnce(t);
  doc.panels[0].blocks = [{ id: 'early-code', type: 'code', source: 'early' }];
  doc.panels[1].blocks = [{ id: 'other-code', type: 'code', source: 'other' }];
  doc.sources = doc.sources.filter(source => ['early', 'other'].includes(source.id));
  const input = path.join(dir, 'single.json'), artifact = path.join(dir, 'single.html');
  fs.writeFileSync(input, JSON.stringify(doc, null, 2) + '\n');
  const delivered = await run(['deliver', 'explainer', input, artifact, '--repo-root', dir, '--json']);
  assert.equal(delivered.status, 0, delivered.stdout + delivered.stderr);
  const raw = rawPayload(artifact);
  assert.equal(raw.dependencyContents, undefined);
  assert.ok(raw.dependencies.every(dep => typeof dep.contentBase64 === 'string' && dep.contentRef === undefined));
});
