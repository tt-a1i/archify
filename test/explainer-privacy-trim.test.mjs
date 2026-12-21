import { siteArtifact } from './helpers/site-artifacts.mjs';
import { runCliInProcess } from './helpers/cli.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { scanHtml } from '../archify/explainer/check.mjs';
import { packPageBundle, unpackPageBundle } from '../archify/explainer/page-bundle.mjs';
import { portableBundle } from '../archify/explainer/render.mjs';
import { computeExplainerRevision } from '../archify/explainer/revision.mjs';
import { validateRetainedExplainerCharts } from '../archify/explainer/sources.mjs';

const run = (args, env = process.env) => runCliInProcess(args, { maxBuffer: 64 * 1024 * 1024, env: { ...env, ARCHIFY_UPDATE_CHECK_DISABLED: '1' } });
const read = file => unpackPageBundle(JSON.parse(scanHtml(fs.readFileSync(file, 'utf8')).scripts.find(s => s.attrs.id === 'archify-explainer-prepared').text));
const manifest = file => JSON.parse(scanHtml(fs.readFileSync(file, 'utf8')).scripts.find(s => s.attrs.id === 'explainer-manifest').text);
function temp(t, prefix) { const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; }
const gitEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
const CITED = "const citedA = 'CITED-LINE-2';\nreturn citedA + input.kind;";
const SERIES = 'xychart-beta\n  x-axis ["Mon", "Tue"]\n  bar "p50" [10, 12]';

function gitRepo(t) {
  const root = temp(t, 'archify-explainer-privacy-repo-');
  const git = (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', env: gitEnv, stdio: ['pipe', 'pipe', 'pipe'] }).trim();
  git('init');
  git('config', 'user.name', 'Archify Test');
  git('config', 'user.email', 'archify@example.test');
  git('remote', 'add', 'origin', 'https://github.com/example/privacy-trim');
  const service = [
    "import { route } from './route.js';",
    "const citedA = 'CITED-LINE-2';",
    'return citedA + input.kind;',
    'const helper = 1;',
    'const helper2 = 2;',
    'const helper3 = 3;',
    'const helper4 = 4;',
    '// UNCITED-MARKER-LINE-8',
    "export const internalNote = 'UNCITED-MARKER-9';",
    'export default {};',
  ].join('\n');
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  fs.mkdirSync(path.join(root, 'data'), { recursive: true });
  fs.writeFileSync(path.join(root, 'src/service.js'), service);
  fs.writeFileSync(path.join(root, 'data/latency.csv'), 'day,p50,p99,internal_note\nMon,10,20,UNCITED-CSV-NOTE-A\nTue,12,22,UNCITED-CSV-NOTE-B\n');
  git('add', '.');
  git('commit', '-m', 'Privacy trim fixture');
  const revision = git('rev-parse', 'HEAD');
  return { root, revision, repository: { url: 'https://github.com/example/privacy-trim', revision } };
}

function document(repository) {
  return {
    schema_version: 1,
    diagram_type: 'explainer',
    meta: { id: 'privacy-trim', title: 'Privacy trim', locale: 'en', repository },
    answer: { summary: 'Only cited excerpts and plotted series travel with the page.' },
    sources: [{ id: 'svc', title: 'Service', path: 'src/service.js', lines: [2, 3] }],
    panels: [
      { id: 'excerpt', title: 'The cited excerpt', blocks: [{ id: 'snippet', type: 'code', source: 'svc' }] },
      { id: 'series', title: 'The plotted series', blocks: [{ id: 'chart1', type: 'chart', data: { kind: 'bar', path: 'data/latency.csv', x: 'day', y: ['p50'] } }] },
      { id: 'notes', title: 'Notes', blocks: [{ id: 'notes-text', type: 'prose', text: 'Original notes.' }] },
    ],
  };
}

async function deliver(root, doc) {
  const input = path.join(root, 'privacy-trim.archify.json');
  const artifact = path.join(root, 'privacy-trim.html');
  fs.writeFileSync(input, JSON.stringify(doc, null, 2) + '\n');
  const result = await run(['deliver', 'explainer', input, artifact, '--repo-root', root, '--json']);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  return { input, artifact };
}

test('shared explainer payload carries only cited excerpts and plotted series', async t => {
  const repo = gitRepo(t);
  const { artifact } = await deliver(repo.root, document(repo.repository));
  const payload = read(artifact);
  const man = manifest(artifact);
  assert.equal(payload.draftOmitted, true);
  for (const key of ['sourceText', 'sourceMap', 'sourcePath', 'diagnostics']) assert.ok(!Object.hasOwn(payload, key), `shared payload must not carry ${key}`);
  assert.ok(!Object.hasOwn(man, 'diagnostics'), 'manifest must not carry diagnostics');
  assert.equal(man.sourceSha256, payload.source.sha256);
  assert.equal(man.revision, computeExplainerRevision(payload));
  assert.ok(!JSON.stringify(payload).includes('UNCITED'), 'shared payload must not contain uncited markers');
  const repoDep = payload.dependencies.find(dep => dep.kind === 'repository' && dep.id === 'svc');
  assert.equal(Buffer.from(repoDep.contentBase64, 'base64').toString('utf8'), CITED);
  const dataDep = payload.dependencies.find(dep => dep.kind === 'data' && dep.id === 'chart1');
  assert.equal(dataDep.series, true);
  assert.equal(Buffer.from(dataDep.contentBase64, 'base64').toString('utf8'), SERIES);
  assert.equal(payload.preparedSources.charts.chart1, SERIES);
});

test('check explainer passes on a trimmed artifact', async t => {
  const repo = gitRepo(t);
  const { artifact } = await deliver(repo.root, document(repo.repository));
  const result = await run(['check', artifact, '--json']);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.doesNotThrow(() => JSON.parse(result.stdout));
});

test('patch explainer works offline on a trimmed artifact and keeps it trimmed', async t => {
  const repo = gitRepo(t);
  const doc = document(repo.repository);
  const { artifact } = await deliver(repo.root, doc);
  // A JSON replacement carries just the target panel object.
  const next = structuredClone(doc.panels.find(panel => panel.id === 'notes'));
  next.blocks[0].text = 'Patched notes.';
  const replacement = path.join(repo.root, 'replacement.json');
  const output = path.join(repo.root, 'patched.html');
  fs.writeFileSync(replacement, JSON.stringify(next, null, 2));
  const result = await run(['patch', 'explainer', artifact, 'notes', replacement, output, '--repo-root', repo.root, '--json']);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const patched = read(output);
  assert.equal(patched.draftOmitted, true);
  assert.ok(!Object.hasOwn(patched, 'sourceText'));
  assert.equal(patched.document.panels.find(panel => panel.id === 'notes').blocks[0].text, 'Patched notes.');
  assert.equal(patched.document.panels.find(panel => panel.id === 'excerpt').blocks[0].source, 'svc');
  const repoDep = patched.dependencies.find(dep => dep.kind === 'repository' && dep.id === 'svc');
  assert.equal(Buffer.from(repoDep.contentBase64, 'base64').toString('utf8'), CITED);
  const check = await run(['check', output, '--json']);
  assert.equal(check.status, 0, check.stdout + check.stderr);
});

test('patch explainer rejects a replacement with a mismatched panel id', async t => {
  const repo = gitRepo(t);
  const doc = document(repo.repository);
  const { artifact } = await deliver(repo.root, doc);
  const next = structuredClone(doc.panels.find(panel => panel.id === 'notes'));
  next.id = 'renamed';
  next.blocks[0].text = 'Patched notes.';
  const replacement = path.join(repo.root, 'replacement.json');
  const output = path.join(repo.root, 'patched.html');
  fs.writeFileSync(replacement, JSON.stringify(next, null, 2));
  const result = await run(['patch', 'explainer', artifact, 'notes', replacement, output, '--repo-root', repo.root, '--json']);
  assert.equal(result.status, 1, result.stdout + result.stderr);
  const failure = JSON.parse(result.stdout);
  assert.ok(failure.diagnostics[0].code.startsWith('explainer/patch-'));
});

// Exercise the pre-trimming format without committing historical Viewer copies.
// There is deliberately no sibling draft to fall back to during patching.
function legacyExplainer(dir, name) {
  const html = fs.readFileSync(siteArtifact(`cases/explainer/${name}.html`), 'utf8');
  const script = scanHtml(html).scripts.find(item => item.attrs.id === 'archify-explainer-prepared');
  const bundle = unpackPageBundle(JSON.parse(script.text));
  delete bundle.draftOmitted;
  bundle.sourcePath = `${name}.archify.md`;
  bundle.sourceText = fs.readFileSync(path.join('docs/cases/explainer', bundle.sourcePath), 'utf8');
  bundle.digest = createHash('sha256').update(JSON.stringify({ ...bundle, digest: undefined })).digest('hex');
  const payload = JSON.stringify(packPageBundle(bundle)).replace(/[<>&\u2028\u2029]/g,
    char => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'));
  const output = path.join(dir, `${name}.html`);
  fs.writeFileSync(output, html.replace(script.text, () => payload));
  return output;
}

test('check explainer still passes on pages with embedded drafts', async t => {
  const dir = temp(t, 'archify-explainer-legacy-');
  for (const name of ['p99-tail-latency', 'first-rental', 'tls-first-visit']) {
    const result = await run(['check', legacyExplainer(dir, name), '--json']);
    assert.equal(result.status, 0, `${name}: ${result.stdout}${result.stderr}`);
  }
});

test('patch explainer still works on pages with embedded drafts', async t => {
  const dir = temp(t, 'archify-explainer-privacy-old-');
  const artifact = legacyExplainer(dir, 'p99-tail-latency');
  const draftText = read(artifact).sourceText;
  // A Markdown replacement is panel-local: only the target panel section
  // (heading through the end of its content) is supplied, located here
  // with ASCII panel-id anchors.
  const panelId = 'why-mean-flat';
  const idAt = draftText.indexOf(`{#${panelId}}`);
  assert.ok(idAt >= 0, 'p99 fixture panel id changed');
  const panelStart = draftText.lastIndexOf('\n', idAt) + 1;
  const nextAt = draftText.indexOf('{#triage-order}', idAt);
  assert.ok(nextAt > idAt, 'p99 fixture next panel changed');
  const panelEnd = draftText.lastIndexOf('\n', nextAt) + 1;
  const panelText = draftText.slice(panelStart, panelEnd);
  const originalValue = '[88, 80, 600]';
  assert.ok(panelText.includes(originalValue), 'p99 fixture chart value changed');
  const replacement = path.join(dir, 'replacement.md');
  fs.writeFileSync(replacement, panelText.replace(originalValue, '[88, 80, 601]'));
  const output = path.join(dir, 'patched.html');
  const result = await run(['patch', 'explainer', artifact, panelId, replacement, output, '--json']);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const patched = read(output);
  const panel = patched.document.panels.find(panel => panel.id === panelId);
  assert.ok(JSON.stringify(panel).includes('[88, 80, 601]'));
  const check = await run(['check', output, '--json']);
  assert.equal(check.status, 0, check.stdout + check.stderr);
});

test('portableBundle strips the draft, binds series and blocks home escapes', () => {
  const sha = text => createHash('sha256').update(text).digest('hex');
  const bundle = {
    schemaVersion: 1,
    kind: 'archify-explainer-prepared',
    sourceText: 'DRAFT',
    sourceMap: { '/panels/0': { start: 0, end: 1 } },
    sourcePath: '/Users/aditya/secret/draft.json',
    diagnostics: [{ code: 'x', message: 'y' }],
    document: { meta: { id: 'unit' }, panels: [] },
    format: 'json',
    baseDir: '/workspaces/project',
    source: { sha256: sha('DRAFT'), bytes: 5 },
    preparedSources: {
      sources: { svc: { id: 'svc', title: 'Service', path: 'src/service.js', lines: [2, 3], text: CITED, sha256: sha('WHOLE FILE'), bytes: 10, revision: 'a'.repeat(40) } },
      charts: { chart1: SERIES },
    },
    preparedDiagrams: { diagrams: {} },
    dependencies: [
      { kind: 'repository', id: 'svc', path: 'src/service.js', sha256: sha('WHOLE FILE'), bytes: 10, contentBase64: Buffer.from('WHOLE FILE').toString('base64'), revision: 'a'.repeat(40) },
      { kind: 'data', id: 'chart1', path: 'data/latency.csv', sha256: sha('day,p50,p99\nMon,10,20\n'), bytes: 20, contentBase64: Buffer.from('day,p50,p99\nMon,10,20\n').toString('base64') },
      { kind: 'data', id: 'secret', path: '/Users/aditya/.aws/credentials', sha256: sha('secret'), bytes: 6, contentBase64: Buffer.from('secret').toString('base64') },
    ],
  };
  const page = portableBundle(bundle, '/workspaces/project');
  assert.equal(page.draftOmitted, true);
  for (const key of ['sourceText', 'sourceMap', 'sourcePath', 'diagnostics']) assert.ok(!Object.hasOwn(page, key));
  const repo = page.dependencies.find(dep => dep.id === 'svc');
  assert.equal(Buffer.from(repo.contentBase64, 'base64').toString('utf8'), CITED);
  assert.equal(page.preparedSources.sources.svc.sha256, repo.sha256);
  const data = page.dependencies.find(dep => dep.id === 'chart1');
  assert.equal(data.series, true);
  assert.equal(Buffer.from(data.contentBase64, 'base64').toString('utf8'), SERIES);
  assert.equal(page.dependencies.find(dep => dep.id === 'secret').path, null);
  const kept = portableBundle({ ...bundle, baseDir: '/workspaces' }, '/workspaces/project');
  assert.equal(kept.baseDir, '..');
});

test('validateRetainedExplainerCharts accepts series-bound chart evidence', () => {
  const doc = { panels: [{ id: 'series', blocks: [{ id: 'chart1', type: 'chart', data: { kind: 'bar', path: 'data/latency.csv', x: 'day', y: ['p50'] } }] }] };
  const seriesDep = { kind: 'data', id: 'chart1', path: 'data/latency.csv', series: true, sha256: createHash('sha256').update(SERIES).digest('hex'), bytes: Buffer.byteLength(SERIES), contentBase64: Buffer.from(SERIES).toString('base64') };
  assert.doesNotThrow(() => validateRetainedExplainerCharts(doc, { dependencies: [seriesDep], rebuiltIds: new Set(), quality: 'showcase', sourceMap: {}, sourcePath: 'draft.json' }));
  assert.throws(() => validateRetainedExplainerCharts(doc, { dependencies: [], rebuiltIds: new Set(), quality: 'showcase', sourceMap: {}, sourcePath: 'draft.json' }), /no frozen data evidence/);
});

test('patch explainer recovers a sibling draft with an uppercase extension', async t => {
  const repo = gitRepo(t);
  const doc = document(repo.repository);
  const { input, artifact } = await deliver(repo.root, doc);
  // Only an uppercase-extension copy of the draft sits beside the page, so
  // recovery must find it through the content-addressed scan, not by name.
  const draft = path.join(repo.root, 'Draft.MD');
  fs.renameSync(input, draft);
  const next = structuredClone(doc.panels.find(panel => panel.id === 'notes'));
  next.blocks[0].text = 'Patched notes.';
  const replacement = path.join(repo.root, 'replacement.json');
  fs.writeFileSync(replacement, JSON.stringify(next, null, 2));
  const output = path.join(repo.root, 'patched.html');
  const result = await run(['patch', 'explainer', artifact, 'notes', replacement, output, '--json']);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const patched = read(output);
  assert.equal(patched.draftOmitted, true);
  assert.equal(patched.document.panels.find(panel => panel.id === 'notes').blocks[0].text, 'Patched notes.');
});

test('patch explainer receipt revision matches the patched page after rebuilding a data chart', async t => {
  const repo = gitRepo(t);
  const doc = document(repo.repository);
  const { artifact } = await deliver(repo.root, doc);
  const before = manifest(artifact);
  const series = doc.panels.find(panel => panel.id === 'series');
  const replacementPanel = { ...series, blocks: [{ id: 'chart1', type: 'chart', data: { kind: 'bar', path: 'data/latency.csv', x: 'day', y: ['p99'] } }] };
  const replacement = path.join(repo.root, 'replacement.json');
  fs.writeFileSync(replacement, JSON.stringify(replacementPanel, null, 2));
  const output = path.join(repo.root, 'patched.html');
  const result = await run(['patch', 'explainer', artifact, 'series', replacement, output, '--json']);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const receipt = JSON.parse(result.stdout);
  const after = manifest(output);
  assert.equal(receipt.revision, after.revision);
  assert.equal(receipt.original.revision, before.revision);
});
