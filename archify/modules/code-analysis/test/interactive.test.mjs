// serve: the one path. Archify delivers first; nothing is analyzed until an
// authorized click; a finished analysis is reused; failures are structured.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { ARCHIFY_AVAILABLE, BAUIFY_ROOT } from './helpers.mjs';
import { injectAnalysisClient, startAnalysisView, parseArgs, runWorker } from '../bin/serve.mjs';
import { withAnalysisOutput } from '../lib/output.mjs';

test('serve: escaped source stays compact and reads exact files from the last successful capture', { skip: !ARCHIFY_AVAILABLE && 'needs an Archify checkout' }, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-large-analysis-'));
  const repo = path.join(dir, 'repo');
  const src = path.join(repo, 'src');
  fs.mkdirSync(src, { recursive: true });
  // About 2 Mi of raw source exceeds the 8 Mi inline budget only after escaping.
  const padding = '/*' + '<'.repeat(1024 * 1024) + '*/\n';
  for (let i = 0; i < 2; i++) fs.writeFileSync(path.join(src, `file-${i}.ts`), `export const value = ${i};\n` + padding);
  const ir = path.join(dir, 'input.json');
  const map = path.join(dir, 'map.json');
  const config = path.join(dir, 'config.json');
  const out = path.join(dir, 'view');
  fs.writeFileSync(ir, JSON.stringify({
    schema_version: 1, diagram_type: 'architecture', meta: { title: 'Large capture', output: 'architecture.html' },
    components: [{ id: 'app', type: 'backend', label: 'App', pos: [40, 40], size: [170, 64] }], connections: [],
  }));
  fs.writeFileSync(map, JSON.stringify({ app: ['src'] }));
  fs.writeFileSync(config, '{}');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const view = await startAnalysisView([repo, '--ir', ir, '--map', map, '--out', out, '--language', 'ts', '--config', config]);
  t.after(() => new Promise(resolve => { view.server.close(resolve); view.server.closeAllConnections?.(); }));
  const headers = { Origin: view.url, 'X-Analysis-Token': view.token };
  const analyze = (refresh = false) => fetch(view.url + '/analyze', { method: 'POST', headers: { ...headers, ...(refresh ? { 'X-Analysis-Refresh': '1' } : {}) } });
  const read = (id, auth = headers) => fetch(view.url + '/source/' + id, { method: 'POST', headers: auth });
  async function sourceId(response) {
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.ok(html.length < 4 * 1024 * 1024, `Initial HTML has ${html.length} UTF-16 code units`);
    const snippets = JSON.parse(html.match(/id="bauify-analysis">([\s\S]*?)<\/script>/)[1]).snippets;
    assert.equal(Object.keys(snippets).length, 2);
    assert.deepEqual(Object.keys(snippets['src/file-0.ts']), ['total', 'sourceId']);
    return snippets['src/file-0.ts'].sourceId;
  }
  const first = await sourceId(await analyze());
  assert.equal((await read(first, {})).status, 403);
  assert.equal((await read('0'.repeat(64))).status, 404);
  await withAnalysisOutput(out, async () => assert.equal((await read(first)).status, 409));
  fs.writeFileSync(path.join(src, 'file-0.ts'), 'export const value = 100;\n' + padding);
  assert.equal((await (await read(first)).json()).lines[0], 'export const value = 0;');
  const second = await sourceId(await analyze(true));
  assert.notEqual(second, first);
  assert.equal((await (await read(first)).json()).lines[0], 'export const value = 0;');
  assert.equal((await (await read(second)).json()).lines[0], 'export const value = 100;');
  fs.writeFileSync(config, '{');
  const failed = await analyze(true);
  assert.equal(failed.status, 500);
  assert.equal((await failed.json()).diagnostics[0].code, 'cli/config-invalid');
  assert.equal(await sourceId(await analyze()), second);
  assert.equal((await (await read(second)).json()).lines[0], 'export const value = 100;');
});

test('worker: retains the stage and fatal reason ahead of native stack frames', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-fatal-analysis-'));
  const preload = path.join(dir, 'fatal.cjs');
  const nodeOptions = process.env.NODE_OPTIONS;
  t.after(() => {
    if (nodeOptions === undefined) delete process.env.NODE_OPTIONS;
    else process.env.NODE_OPTIONS = nodeOptions;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  fs.writeFileSync(preload, `const { writeSync } = require('node:fs');
process.stdin.resume();
process.stdin.on('end', () => {
  writeSync(2, 'archify-analysis-stage=overlay\\nFATAL ERROR: JavaScript heap out of memory\\nframe 1\\nframe 2\\nframe 3\\nframe 4\\n');
  process.exit(134);
});
`);
  process.env.NODE_OPTIONS = `${nodeOptions || ''} --require "${preload.replaceAll('\\', '/')}"`.trim();
  await assert.rejects(runWorker({ out: path.join(dir, 'view') }), error => {
    const [diagnostic] = error.diagnostics;
    assert.equal(diagnostic.code, 'analysis/worker-heap-limit');
    assert.deepEqual(diagnostic.evidence, { stage: 'overlay', exitCode: 134, signal: null, fatal: 'FATAL ERROR: JavaScript heap out of memory' });
    return true;
  });
});

test('worker: identifies a string-length failure at the stage that raised it', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-string-limit-'));
  const preload = path.join(dir, 'string-limit.cjs');
  const nodeOptions = process.env.NODE_OPTIONS;
  const failure = process.env.ARCHIFY_TEST_STRING_FAILURE;
  t.after(() => {
    if (nodeOptions === undefined) delete process.env.NODE_OPTIONS;
    else process.env.NODE_OPTIONS = nodeOptions;
    if (failure === undefined) delete process.env.ARCHIFY_TEST_STRING_FAILURE;
    else process.env.ARCHIFY_TEST_STRING_FAILURE = failure;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  fs.writeFileSync(preload, `const stringify = JSON.stringify;
JSON.stringify = function (value, ...args) {
  if (value?.generator === 'bauify') throw new RangeError(process.env.ARCHIFY_TEST_STRING_FAILURE);
  return stringify(value, ...args);
};
`);
  process.env.NODE_OPTIONS = `${nodeOptions || ''} --require "${preload.replaceAll('\\', '/')}"`.trim();
  const root = path.join(BAUIFY_ROOT, 'test/fixtures/ts-basic');
  for (const [message, code] of [['Invalid string length', 'analysis/string-limit'], ['Other range error', 'internal/unclassified']]) {
    process.env.ARCHIFY_TEST_STRING_FAILURE = message;
    await assert.rejects(runWorker({ root, out: path.join(dir, code.split('/')[1]), language: 'ts' }), error => {
      assert.equal(error.diagnostics[0].code, code);
      assert.equal(error.diagnostics[0].evidence.stage, 'overlay');
      return true;
    });
  }
});

test('serve: delivers, waits for an authorized click, reuses the completed analysis', { skip: ARCHIFY_AVAILABLE ? false : 'needs an Archify checkout' }, async (t) => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-click-analysis-'));
  t.after(() => fs.rmSync(out, { recursive: true, force: true }));
  const fixture = path.join(BAUIFY_ROOT, 'test/fixtures/ts-basic');
  const ir = path.join(out, 'fixture.architecture.json');
  fs.writeFileSync(ir, JSON.stringify({
    schema_version: 1, diagram_type: 'architecture', meta: { title: 'ts-basic', output: 'architecture.html', quality_profile: 'standard' },
    components: [
      { id: 'app', type: 'backend', label: 'App', pos: [40, 40], size: [170, 64]},
      { id: 'lib', type: 'backend', label: 'Lib', pos: [300, 40], size: [170, 64] },
    ],
    connections: [{ from: 'app', to: 'lib', label: 'uses' }],
  }));
  const map = path.join(out, 'map.json'); fs.writeFileSync(map, JSON.stringify({ app: ['src'], lib: ['src-lib'] }));
  const config = path.join(out, 'config.json');
  const view = await startAnalysisView([fixture, '--ir', ir, '--out', path.join(out, 'view'), '--language', 'ts', '--map', map, '--config', config]);
  const sockets = new Set();
  view.server.on('connection', socket => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  t.after(() => new Promise((resolve) => {
    view.server.close(resolve);
    for (const socket of sockets) socket.destroy();
  }));
  assert.ok(fs.existsSync(view.delivered), 'Archify delivered the diagram before anything else');
  const facts = path.join(out, 'view/analysis/raw-facts.json');
  const page = await (await fetch(view.url)).text();
  assert.match(page, /code-analysis-start/, 'the page carries the Code Analysis button script');
  assert.doesNotMatch(page, /id="bauify-analysis"/, 'no analysis in the page before the click');
  assert.equal(fs.existsSync(facts), false, 'nothing ran before the click');
  assert.equal((await fetch(view.url + '/analyze', { method: 'POST' })).status, 403);
  const headers = { Origin: view.url, 'X-Analysis-Token': view.token };
  assert.equal((await fetch(view.url + '/analyze', { method: 'POST', headers: { ...headers, Origin: 'https://example.com' } })).status, 403);
  assert.equal(fs.existsSync(facts), false);
  // A missing --config file is a structured failure the page can show and retry.
  const failure = await fetch(view.url + '/analyze', { method: 'POST', headers });
  assert.equal(failure.status, 500);
  const body = await failure.json();
  assert.equal(body.diagnostics[0].code, 'cli/config-missing');
  fs.writeFileSync(config, '{}');
  const responses = await Promise.all([1, 2].map(() => fetch(view.url + '/analyze', { method: 'POST', headers })));
  for (const response of responses) { assert.equal(response.status, 200); assert.match(await response.text(), /id="bauify-analysis"/); }
  assert.equal(fs.existsSync(facts), true);
  const written = fs.statSync(facts).mtimeMs;
  assert.equal((await fetch(view.url + '/analyze', { method: 'POST', headers })).status, 200);
  assert.equal(fs.statSync(facts).mtimeMs, written, 'a second click reuses the result');
  assert.equal(fs.readFileSync(view.delivered, 'utf8').includes('bauify-analysis'), false, 'the delivered artifact stays untouched');
  fs.appendFileSync(ir, '\n');
  assert.equal((await fetch(view.url + '/analyze', { method: 'POST', headers })).status, 409, 'changed IR also invalidates cached analysis responses');
});

test('serve: editing or removing the IR requires redelivery before the first analysis', { skip: !ARCHIFY_AVAILABLE && 'needs an Archify checkout' }, async t => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-ir-change-'));
  t.after(() => fs.rmSync(out, { recursive: true, force: true }));
  const ir = path.join(out, 'input.json');
  const original = JSON.stringify({ schema_version: 1, diagram_type: 'architecture', meta: { title: 'Snapshot', output: 'architecture.html' }, components: [{ id: 'before', type: 'backend', label: 'Before', pos: [40, 40], size: [170, 64] }], connections: [] });
  fs.writeFileSync(ir, original);
  const view = await startAnalysisView([path.join(BAUIFY_ROOT, 'test/fixtures/ts-basic'), '--ir', ir, '--out', path.join(out, 'view'), '--language', 'ts']);
  const sockets = new Set();
  view.server.on('connection', socket => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
  t.after(() => new Promise(resolve => { view.server.close(resolve); for (const socket of sockets) socket.destroy(); }));
  const html = fs.readFileSync(view.delivered, 'utf8');
  assert.match(html, /data-node-id="before"/);
  const headers = { Origin: view.url, 'X-Analysis-Token': view.token };
  for (const update of [() => fs.writeFileSync(ir, original.replaceAll('before', 'after')), () => fs.writeFileSync(ir, '{'), () => fs.unlinkSync(ir)]) {
    update();
    const response = await fetch(view.url + '/analyze', { method: 'POST', headers });
    assert.equal(response.status, 409);
    assert.equal((await response.json()).diagnostics[0].code, 'analysis/architecture-changed');
    assert.equal(fs.existsSync(path.join(out, 'view/analysis/raw-facts.json')), false);
    assert.equal(fs.readFileSync(view.delivered, 'utf8'), html);
  }
  fs.writeFileSync(ir, original);
  const response = await fetch(view.url + '/analyze', { method: 'POST', headers });
  assert.equal(response.status, 200);
  const payload = JSON.parse((await response.text()).match(/id="bauify-analysis">([\s\S]*?)<\/script>/)[1]);
  assert.deepEqual(payload.components.map(c => c.id), ['before']);
  assert.equal(fs.readFileSync(ir, 'utf8'), original, 'the server never rewrites the input');
});

test('serve: the analysis client follows the complete diagram payload even with literal body tags', () => {
  const prefix = '<html><body><script type="application/json">{"title":"</body>"}</script>';
  const page = injectAnalysisClient(prefix + '</body></html>', { token: 'test', locale: 'en', standalone: false });
  assert.ok(page.startsWith(prefix + '<script>'));
  assert.ok(page.endsWith('</script></body></html>'));
  assert.match(page.slice(prefix.length), /code-analysis-start/);
});

test('serve: a malformed request URL returns 400 and leaves the workbench available', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-url-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const view = await startAnalysisView([root, '--out', path.join(root, 'view')]);
  t.after(() => { view.server.closeAllConnections(); view.server.close(); });
  // Send the request target verbatim. fetch would normalize it before sending.
  const status = await new Promise((resolve, reject) => {
    const request = http.get(view.url, { path: '//[' }, response => {
      response.resume();
      resolve(response.statusCode);
    });
    request.setTimeout(5000, () => request.destroy(new Error('no response to malformed URL')));
    request.on('error', reject);
  });
  assert.equal(status, 400);
  assert.equal((await fetch(view.url + '/?analysis=open')).status, 200);
});

test('serve: arguments are validated up front', () => {
  assert.throws(() => parseArgs([]), /Usage/);
  assert.throws(() => parseArgs(['repo', '--ir', 'x.json']), /--out/);
  assert.throws(() => parseArgs(['repo', '--ir', 'x.json', '--out', 'o', '--bogus', '1']), /Invalid option/);
  assert.deepEqual(parseArgs(['repo', '--ir', 'x.json', '--out', 'o', '--language', 'py']).options, { '--ir': 'x.json', '--out': 'o', '--language': 'py' });
});

test('serve: reads the required IR before creating output', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-invalid-ir-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const ir = path.join(root, 'invalid.json');
  const out = path.join(root, 'view');
  fs.writeFileSync(ir, '{');
  await assert.rejects(startAnalysisView([root, '--ir', ir, '--out', out, '--language', 'ts']), SyntaxError);
  assert.equal(fs.existsSync(out), false);
});

test('serve: /task builds a checked AI task for findings of the current result only', { skip: !ARCHIFY_AVAILABLE && 'needs an Archify checkout' }, async (t) => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-task-serve-'));
  t.after(() => fs.rmSync(out, { recursive: true, force: true }));
  const repo = path.join(out, 'repo');
  fs.cpSync(path.join(BAUIFY_ROOT, 'test/fixtures/py-tasks'), repo, { recursive: true });
  const ir = path.join(out, 'arch.json');
  fs.writeFileSync(ir, JSON.stringify({
    schema_version: 1, diagram_type: 'architecture', meta: { title: 'py-tasks', output: 'architecture.html', quality_profile: 'standard' },
    components: [{ id: 'app', type: 'backend', label: 'App', pos: [40, 40], size: [170, 64] }, { id: 'web', type: 'frontend', label: 'Web', pos: [300, 40], size: [170, 64] }],
    connections: [{ from: 'web', to: 'app', label: 'calls' }],
  }));
  const view = await startAnalysisView([repo, '--ir', ir, '--out', path.join(out, 'view'), '--language', 'py', '--config', path.join(repo, 'analysis.config.json')]);
  t.after(() => new Promise((resolve) => { view.server.close(resolve); view.server.closeAllConnections?.(); }));
  const headers = { Origin: view.url, 'X-Analysis-Token': view.token, 'Content-Type': 'application/json' };
  const post = (body, h = headers) => fetch(view.url + '/task', { method: 'POST', headers: h, body: typeof body === 'string' ? body : JSON.stringify(body) });

  assert.equal((await post({ ids: ['COMP-000000000000'] }, { ...headers, 'X-Analysis-Token': 'wrong' })).status, 403);
  assert.equal((await post({ ids: ['COMP-000000000000'] }, { ...headers, Origin: 'https://example.com' })).status, 403);
  const early = await post({ ids: ['COMP-000000000000'] });
  assert.equal(early.status, 409);
  assert.equal((await early.json()).diagnostics[0].code, 'task/no-analysis');

  assert.equal((await fetch(view.url + '/analyze', { method: 'POST', headers })).status, 200);
  const findings = JSON.parse(fs.readFileSync(path.join(out, 'view/analysis/findings.json'), 'utf8'));
  const id = findings.diagnostics.find((d) => d.code === 'complexity/function').id;
  for (const bad of ['not json', { ids: [] }, { ids: ['../../etc/passwd'] }, { ids: 'x' }]) assert.equal((await post(bad)).status, 400, JSON.stringify(bad));
  assert.equal((await post({ ids: ['COMP-000000000000'] })).status, 422, 'an id not in the current result is refused');

  const ok = await post({ ids: [id] });
  assert.equal(ok.status, 200);
  const { task, markdown } = await ok.json();
  assert.equal(task.evidence.status, 'valid');
  assert.match(markdown, /^# Reduce the complexity of route/);

  // The source changes after the analysis: the task says so instead of passing the old evidence off as current.
  const engine = path.join(repo, 'app/engine.py');
  fs.writeFileSync(engine, fs.readFileSync(engine, 'utf8').replace('return "help"', 'return "usage"'));
  const changed = await (await post({ ids: [id] })).json();
  assert.equal(changed.task.evidence.status, 'changed');
});
