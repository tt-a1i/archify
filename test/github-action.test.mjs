import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { assertCamoSafeSvg } from '../archify/renderers/shared/svg-bake.mjs';
import { commentTarget, upsertComment } from '../integrations/github-action/lib/github.mjs';
import { inputs } from '../integrations/github-action/lib/inputs.mjs';

const action = fileURLToPath(new URL('../integrations/github-action/', import.meta.url));
const runner = path.join(action, 'run.mjs');
const metadata = parse(fs.readFileSync(path.join(action, 'action.yml'), 'utf8'));
const fixture = side => fs.readFileSync(new URL(`../archify/examples/checkout-platform.${side}.architecture.json`, import.meta.url));
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const marker = '<!-- archify-action-report:architecture -->';
const environment = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP };

function workspace(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-action-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const root = fs.realpathSync(dir);
  const write = (file, bytes) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), bytes);
  };
  const read = file => fs.readFileSync(path.join(root, file), 'utf8');
  function run(env = {}, args = [], status = 0) {
    const outputs = path.join(root, 'outputs');
    const summary = path.join(root, 'summary');
    write('outputs', '');
    write('summary', '');
    const result = spawnSync(process.execPath, [runner, ...args], {
      cwd: root, encoding: 'utf8', timeout: 60_000,
      env: { ...environment, GITHUB_WORKSPACE: root, GITHUB_OUTPUT: outputs, GITHUB_STEP_SUMMARY: summary, ...env },
    });
    assert.ifError(result.error);
    assert.equal(result.status, status, `${result.stdout}\n${result.stderr}`);
    const values = {};
    const lines = read('outputs').trimEnd().split(/\r?\n/);
    for (let i = 0; i < lines.length && lines[i]; i++) {
      if (lines[i].includes('<<')) {
        const [name, delimiter] = lines[i].split('<<');
        const end = lines.indexOf(delimiter, i + 1);
        assert.ok(end > i, 'multiline output must be terminated');
        values[name] = lines.slice(i + 1, end).join('\n');
        i = end;
      } else {
        const index = lines[i].indexOf('=');
        values[lines[i].slice(0, index)] = lines[i].slice(index + 1);
      }
    }
    const receipt = values['receipt-json'] && JSON.parse(read(values['receipt-json']));
    return { ...result, values, receipt, markdown: read('summary').trimEnd() };
  }
  return { root, read, write, run };
}

function repository(t) {
  const local = workspace(t);
  const git = (...args) => execFileSync('git', args, {
    cwd: local.root, encoding: 'utf8', stdio: 'pipe', env: {
      ...environment, GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: '1',
      GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
      GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
      GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z',
    },
  }).trim();
  git('init', '--quiet', '-b', 'base');
  function commit(name) {
    if (name !== 'base') git('switch', '-q', '-c', name);
    git('add', '--', '.');
    git('commit', '-qm', name);
    return git('rev-parse', `refs/heads/${name}`);
  }
  return { ...local, commit, git };
}

test('composite metadata binds inputs through the environment and exposes all report outputs', () => {
  assert.equal(metadata.name, 'archify-action');
  assert.ok(metadata.description);
  assert.equal(metadata.runs.using, 'composite');
  const [step] = metadata.runs.steps;
  assert.ok(step.id && step.shell && step.run);
  assert.doesNotMatch(step.run, /\$\{\{/, 'inputs must never be expanded into shell source');
  const defaults = {
    mode: 'auto', preset: 'classic', theme: 'both', 'comment-pr': 'true', 'fail-on-drift': 'false',
    'artifact-dir': '.archify-action', language: 'ts', 'comment-id': 'architecture',
  };
  for (const name of [...Object.keys(defaults), 'base-diagram', 'head-diagram', 'base-ref', 'head-ref',
    'diagram-path', 'analysis-path', 'preview-base-url', 'github-token']) {
    const field = metadata.inputs[name];
    assert.ok(field.description && !field.required, name);
    assert.equal(field.default, defaults[name]);
    assert.equal(step.env[`INPUT_${name.toUpperCase().replaceAll('-', '_')}`], `\${{ inputs.${name} }}`);
  }
  for (const name of ['summary-markdown', 'artifact-html', 'svg-light', 'svg-dark', 'receipt-json', 'has-changes', 'drift-status']) {
    assert.ok(metadata.outputs[name].description);
    assert.equal(metadata.outputs[name].value, `\${{ steps.${step.id}.outputs.${name} }}`);
  }
});

test('tracked snapshots use Git on both sides, verify the delta and bake both themes, then rerun cleanly', t => {
  const { commit, read, write, run } = repository(t);
  const file = 'docs/architecture.json';
  write(file, fixture('base'));
  const base = commit('base');
  write(file, fixture('head'));
  const head = commit('head');
  write(file, 'dirty checkout');
  const env = { INPUT_DIAGRAM_PATH: file, INPUT_BASE_REF: 'base', INPUT_HEAD_REF: 'refs/heads/head', INPUT_PRESET: 'blueprint' };
  const { receipt, values, markdown } = run(env, ['--dry-run']);
  assert.deepEqual(receipt.pins, { base, head });
  assert.equal(values['has-changes'], 'true');
  assert.equal(values['drift-status'], 'drift');
  assert.equal(values['receipt-json'], '.archify-action/receipt.json');
  const [{ comparison, svg }] = receipt.diagrams;
  assert.equal(comparison.command, 'compare');
  assert.equal(comparison.base.rawSha256, sha256(fixture('base')));
  assert.equal(comparison.head.rawSha256, sha256(fixture('head')));
  assert.deepEqual(comparison.summary.components, { added: 1, changed: 1, removed: 1, moved: 1, evidenceChanged: 0 });
  assert.deepEqual(comparison.summary.connections, { added: 1, changed: 2, removed: 1, rerouted: 1 });
  assert.equal(comparison.summary.boundaries.changed, 2);
  assert.ok(comparison.validation.checkCount > 0);
  assert.equal(comparison.validation.checksPassed, comparison.validation.checkCount);
  const html = read(values['artifact-html']);
  assert.equal(sha256(html), comparison.artifact.sha256);
  for (const view of ['base', 'delta', 'head']) assert.ok(html.includes(`data-view="${view}"`));
  for (const theme of ['light', 'dark']) {
    const image = read(values[`svg-${theme}`]);
    assert.equal(sha256(image), svg[theme].sha256);
    assert.ok(assertCamoSafeSvg(image).ok);
    assert.ok(image.includes(`data-theme="${theme}"`));
    assert.match(image, /data-preset="blueprint"/);
    assert.match(image, /Fraud Gate/);
    assert.doesNotMatch(image, /Session Cache/);
  }
  assert.equal(read('.archify-action/comment.md'), markdown + '\n');
  assert.equal(values['summary-markdown'], markdown);
  assert.ok(markdown.startsWith(marker));
  assert.match(markdown, /semantic \*\*4\*\*.*topology \*\*3\*\*.*geometry \*\*3\*\*/);
  assert.match(markdown, /<details>[\s\S]*authorize-payment[\s\S]*\/fromSide/);
  assert.match(markdown, /<picture>.*prefers-color-scheme: dark.*architecture-dark\.svg.*architecture-light\.svg/);
  assert.ok(markdown.includes(comparison.artifact.sha256.slice(0, 12)));
  assert.match(markdown, /\[Archify\]\(https:\/\/archify\.si\) .* · \[GitHub\]\(https:\/\/github\.com\/tt-a1i\/archify\) · <code>\.archify-action\/receipt\.json<\/code>/);

  const clean = run({ ...env, INPUT_BASE_REF: head, INPUT_THEME: 'dark', INPUT_FAIL_ON_DRIFT: 'true' });
  assert.equal(clean.values['has-changes'], 'false');
  assert.equal(clean.values['drift-status'], 'clean');
  assert.match(clean.markdown, /No changes/);
  assert.equal(clean.values['svg-light'], '');
  assert.match(read(clean.values['svg-dark']), /data-theme="dark"/);
  assert.throws(() => read(values['svg-light']), { code: 'ENOENT' });
  write(clean.values['svg-dark'], 'edited by a collaborator');
  assert.match(run(env, [], 1).stderr, /edited or unrelated/);
  assert.equal(read(clean.values['svg-dark']), 'edited by a collaborator');
});

test('auto discovers a PR rename from the merge base and publishes outputs before a strict failure', t => {
  const { root, commit, write, run, git } = repository(t);
  const old = 'docs/old.architecture.json', current = 'docs/[@team](link).architecture.json';
  write(old, fixture('base'));
  write('src/service.js', 'export const x = 1;');
  const base = commit('base');
  fs.unlinkSync(path.join(root, old));
  write(current, fixture('head'));
  write('src/dist/generated.js', 'throw new Error("excluded");');
  const head = commit('feature');
  git('switch', '--detach', base);
  write('src/service.js', 'export const x = 2;');
  const upstream = commit('upstream');
  write('event.json', JSON.stringify({ pull_request: { base: { sha: upstream }, head: { sha: head } } }));
  const env = { GITHUB_EVENT_NAME: 'pull_request', GITHUB_EVENT_PATH: path.join(root, 'event.json'),
    INPUT_ANALYSIS_PATH: 'src', INPUT_ARTIFACT_DIR: 'out/report', INPUT_PREVIEW_BASE_URL: 'https://assets.example.org/pr/23/' };
  const result = run(env, ['--fail-on-drift', 'true'], 1);
  assert.equal(result.values['drift-status'], 'drift');
  assert.deepEqual(result.receipt.pins, { base, head });
  assert.equal(result.receipt.analysis, null);
  assert.equal(result.receipt.diagrams.length, 1);
  assert.equal(result.receipt.diagrams[0].basePath, old);
  assert.equal(result.receipt.diagrams[0].headPath, current);
  assert.doesNotMatch(result.markdown, /@team|\]\(link\)/);
  assert.match(result.markdown, /<picture>.*https:\/\/assets\.example\.org\/pr\/23\/architecture-dark\.svg/);
  assert.ok(result.values['artifact-html'].startsWith('out/report/'));
  const noop = run({ ...env, INPUT_BASE_REF: head });
  assert.equal(noop.values['has-changes'], 'false');
  assert.equal(noop.values['drift-status'], 'skipped');
  assert.equal(noop.values['artifact-html'], '');
  write('event.json', '{}');
  assert.match(run(env, [], 1).stderr, /Missing base or head commit SHA/);
});

test('discovery treats renames across the diagram suffix as removals and additions', t => {
  const { write, git, commit, run } = repository(t);
  write('old.architecture.json', fixture('base'));
  write('other.json', fixture('head'));
  commit('base');
  git('mv', 'old.architecture.json', 'old.json');
  git('mv', 'other.json', 'new.architecture.json');
  commit('feature');
  const { receipt, values } = run({ INPUT_FAIL_ON_DRIFT: 'true' }, [], 1);
  assert.equal(values['drift-status'], 'drift');
  const removed = receipt.diagrams.find(d => d.basePath === 'old.architecture.json');
  assert.equal(removed.headPath, null);
  assert.deepEqual(removed.drift, ['Tracked diagram removed']);
  assert.equal(receipt.diagrams.find(d => d.headPath === 'new.architecture.json').basePath, null);
});

test('auto reports additions and removals honestly when there is no shared history for either diagram', t => {
  const { root, commit, write, run, read } = repository(t);
  write('gone.architecture.json', fixture('base'));
  commit('base');
  fs.unlinkSync(path.join(root, 'gone.architecture.json'));
  write('new.architecture.json', JSON.stringify({
    schema_version: 1, diagram_type: 'architecture', meta: { title: 'New service', output: 'new.html' },
    components: [{ id: 'api', type: 'backend', label: 'New API', pos: [100, 100], size: [160, 80] }],
    connections: [], boundaries: [],
  }));
  commit('feature');
  const { values, receipt, markdown } = run({}, ['--theme', 'light']);
  assert.equal(values['artifact-html'], '');
  assert.equal(values['svg-dark'], '');
  assert.equal(values['drift-status'], 'drift');
  assert.match(read(values['svg-light']), /New API/);
  assert.equal(receipt.diagrams.length, 2);
  assert.ok(receipt.diagrams.every(diagram => !diagram.comparison));
  assert.match(markdown, /Tracked diagram removed/);
  assert.match(markdown, /New diagram/);
});

test('explicit snapshots outside Git allow geometry changes but report broken validation without stale artifacts', t => {
  const { write, run, read } = workspace(t);
  const pair = { INPUT_MODE: 'compare', INPUT_BASE_DIAGRAM: 'before.json', INPUT_HEAD_DIAGRAM: 'after.json', INPUT_FAIL_ON_DRIFT: 'true' };
  write('before.json', fixture('base'));
  const moved = JSON.parse(fixture('base'));
  moved.components.find(node => node.id === 'queue').pos[1] += 20;
  write('after.json', JSON.stringify(moved));
  const valid = run(pair, ['--theme', 'light']);
  assert.equal(valid.values['has-changes'], 'true');
  assert.equal(valid.values['drift-status'], 'clean');
  assert.equal(valid.receipt.diagrams[0].comparison.summary.components.moved, 1);
  write('after.json', '{"diagram_type":"architecture","meta":{"title":"::warning::untrusted"}}');
  const result = run(pair, [], 1);
  assert.equal(result.values['drift-status'], 'error');
  assert.ok(result.receipt.diagrams[0].failure.diagnostics.some(d => d.side === 'head'));
  assert.equal(result.values['artifact-html'], '');
  assert.throws(() => read(valid.values['artifact-html']), { code: 'ENOENT' });
  assert.doesNotMatch(result.stdout + result.stderr + result.markdown, /::warning::untrusted/);
});

test('Code Analysis gates new cycles, complexity and undeclared relations using pinned source without publishing source', t => {
  const { root, write, read, run, commit } = repository(t);
  write('docs/architecture.json', fixture('head'));
  write('src/checkout/index.js', 'import { check } from "../fraud/index.js"; export const pay = check;\n');
  write('src/fraud/index.js', 'export const check = true;\n');
  const base = commit('base');
  const branches = Array.from({ length: 26 }, (_, i) => `  if (x === ${i}) return true;`).join('\n');
  write('src/fraud/index.js', `import { pay } from "../checkout/index.js";\n// OMIT_THIS_SOURCE\nexport function check(x) {\n${branches}\n  return pay(x);\n}\n`);
  const head = commit('head');
  write('src/fraud/index.js', 'export const check = true;\n');
  const { receipt, markdown, values } = run({}, ['--mode', 'code-analysis', '--base-ref', base, '--head-ref', head,
    '--analysis-path', 'src', '--diagram-path', 'docs/architecture.json', '--fail-on-drift', 'true'], 1);
  assert.equal(values['drift-status'], 'drift');
  assert.equal(values['has-changes'], 'true');
  assert.equal(receipt.analysis.changedSources, 1);
  assert.ok(receipt.analysis.regressions.some(f => f.code === 'coupling/import-cycle' && f.severity === 'error'));
  assert.ok(receipt.analysis.regressions.some(f => f.code === 'complexity/function' && f.severity === 'warning'));
  assert.equal(receipt.analysis.componentDrift.summary.newUndeclared, 1);
  assert.match(markdown, /Cyclomatic complexity.*check.*new → 27/);
  assert.match(markdown, /fraud.*→.*checkout.*new-undeclared/);
  assert.match(markdown, /coupling\/import-cycle/);
  assert.deepEqual(fs.readdirSync(path.join(root, '.archify-action')).sort(), ['comment.md', 'receipt.json']);
  assert.doesNotMatch(markdown + read(values['receipt-json']), /OMIT_THIS_SOURCE/);
});

test('scoped TypeScript detects cycles through pinned root aliases and excludes unrelated sources', t => {
  const { write, run, commit } = repository(t);
  write('tsconfig.json', JSON.stringify({ compilerOptions: { paths: { '@app/*': ['src/*'] } } }));
  write('src/api.ts', 'import "./store";');
  write('src/store.ts', 'export const store = 1;');
  commit('base');
  write('src/store.ts', 'import "@app/api";');
  write('outside.ts', 'export const outside = 1;');
  commit('feature');
  write('tsconfig.json', '{}');
  const { receipt, values } = run({ INPUT_ANALYSIS_PATH: 'src', INPUT_FAIL_ON_DRIFT: 'true' }, [], 1);
  assert.equal(values['drift-status'], 'drift');
  assert.equal(receipt.analysis.coverage.files.analyzed, 2);
  assert.ok(receipt.analysis.regressions.some(f => f.code === 'coupling/import-cycle'));
});

test('strict analysis flags an inconclusive dependency on a newly mapped component', t => {
  const { write, run, commit } = repository(t);
  write('docs/architecture.json', fixture('head'));
  write('src/fraud/index.js', 'export const check = true;');
  commit('base');
  write('src/checkout/index.js', 'export const pay = true;');
  write('src/fraud/index.js', 'import { pay } from "../checkout/index.js"; export const check = pay;');
  commit('feature');
  const { receipt, markdown, values } = run({ INPUT_MODE: 'code-analysis', INPUT_ANALYSIS_PATH: 'src',
    INPUT_DIAGRAM_PATH: 'docs/architecture.json', INPUT_FAIL_ON_DRIFT: 'true' }, [], 1);
  assert.equal(values['drift-status'], 'drift');
  assert.deepEqual(receipt.analysis.regressions, []);
  assert.equal(receipt.analysis.componentDrift.summary.newUndeclared, 0);
  assert.match(markdown, /fraud.*→.*checkout.*inconclusive/);
  assert.match(markdown, /Incomplete source comparison/);
});

test('auto checks changed Python sources without attributing an existing complexity warning to the PR', t => {
  const { write, run, commit } = repository(t);
  const conditions = Array.from({ length: 25 }, (_, i) => `    if x == ${i}: return ${i}`).join('\n');
  write('src/service.py', `def dispatch(x):\n${conditions}\n    return 0\n`);
  write('src/start.py', 'print(1)\n');
  commit('base');
  write('src/start.py', 'print(2)\n');
  commit('feature');
  const { receipt, values } = run({ INPUT_ANALYSIS_PATH: 'src', INPUT_LANGUAGE: 'py', INPUT_FAIL_ON_DRIFT: 'true' });
  assert.equal(receipt.analysis.counts.warning, 1);
  assert.deepEqual(receipt.analysis.regressions, []);
  assert.equal(values['drift-status'], 'clean');
  assert.equal(values['has-changes'], 'true');
});

function commentFixture() {
  const repo = 'example/project';
  const env = { GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'pull_request', GITHUB_REPOSITORY: repo, INPUT_GITHUB_TOKEN: 'fixture-only' };
  const event = { pull_request: { number: 23, base: { repo: { full_name: repo } }, head: { repo: { full_name: repo, fork: false } } } };
  return { event, env };
}

test('sticky comments page past copied markers, create once, PATCH in place, and avoid a redundant write', async t => {
  const { event, env } = commentFixture();
  const target = commentTarget(inputs([], env), event, env);
  const comments = Array.from({ length: 100 }, (_, i) => ({
    id: i + 1, user: { login: i === 0 ? 'another-user' : 'github-actions[bot]' },
    body: i === 0 ? marker : '<!-- archify-action-report:another-job -->',
  }));
  const calls = [];
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    let body = '';
    for await (const chunk of req) body += chunk;
    if (url.pathname.endsWith('/24/comments')) {
      res.writeHead(403).end(req.headers.authorization);
      return;
    }
    if (url.pathname.endsWith('/25/comments')) {
      res.writeHead(302, { location: '/redirect' }).end();
      return;
    }
    calls.push({ method: req.method, path: url.pathname, auth: req.headers.authorization });
    res.setHeader('Content-Type', 'application/json');
    if (req.method === 'GET') {
      const offset = (Number(url.searchParams.get('page')) - 1) * 100;
      res.end(JSON.stringify(comments.slice(offset, offset + 100)));
    } else {
      const text = JSON.parse(body).body;
      if (req.method === 'POST') comments.push({ id: 101, body: text, user: { login: 'github-actions[bot]' } });
      if (req.method === 'PATCH') comments.at(-1).body = text;
      res.writeHead(req.method === 'POST' ? 201 : 200).end(JSON.stringify(comments.at(-1)));
    }
  });
  server.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  // The production origin guard stays in place. Only the test transport
  // points to the loopback listener.
  target.api = `http://127.0.0.1:${server.address().port}`;
  assert.equal(await upsertComment(target, marker + '\nFirst push'), 'created');
  assert.equal(await upsertComment(target, marker + '\nSecond push'), 'updated');
  assert.equal(await upsertComment(target, marker + '\nSecond push'), 'unchanged');
  assert.equal(comments.length, 101);
  assert.equal(comments[0].body, marker);
  assert.equal(comments.at(-1).body, marker + '\nSecond push');
  assert.ok(calls.every(call => call.auth === 'Bearer fixture-only'));
  assert.deepEqual(calls.filter(call => call.method !== 'GET').map(({ method, path }) => [method, path]), [
    ['POST', '/repos/example/project/issues/23/comments'],
    ['PATCH', '/repos/example/project/issues/comments/101'],
  ]);
  await assert.rejects(upsertComment({ ...target, number: 24 }, marker), error => {
    assert.match(error.message, /HTTP 403/);
    assert.doesNotMatch(error.message, /fixture-only/);
    return true;
  });
  await assert.rejects(upsertComment({ ...target, number: 25 }, marker), /GET failed/);
  assert.ok(!calls.some(call => call.path === '/redirect'));
});

test('missing tokens, dry runs, forks, local runs and unrelated events cannot post', () => {
  const { env, event } = commentFixture();
  const target = (overrides = {}, args = []) => commentTarget(inputs(args, { ...env, ...overrides }), event, { ...env, ...overrides });
  assert.equal(target({ INPUT_GITHUB_TOKEN: '' }), null);
  assert.equal(target({ INPUT_COMMENT_PR: 'false' }), null);
  assert.equal(target({ GITHUB_ACTIONS: undefined }), null);
  assert.equal(target({ GITHUB_EVENT_NAME: 'pull_request_target' }), null);
  assert.equal(target({}, ['--dry-run']), null);
  assert.throws(() => target({ GITHUB_API_URL: 'https://other.example' }), /API origin/);
  event.pull_request.head.repo.full_name = 'someone/fork';
  assert.equal(target(), null);
  event.pull_request.head.repo.fork = true;
  event.pull_request.head.repo.full_name = env.GITHUB_REPOSITORY;
  assert.equal(target(), null);
});

test('unsafe workflow input values are rejected before accessing Git', () => {
  for (const [values, expected] of [
    [{ INPUT_ARTIFACT_DIR: '.git/hooks' }, /artifact-dir/],
    [{ INPUT_ANALYSIS_PATH: 'src/../../etc' }, /analysis-path/],
    [{ INPUT_ARTIFACT_DIR: 'report\nother=oops' }, /artifact-dir/],
    [{ INPUT_HEAD_REF: '$(touch injected)' }, /Git ref/],
    [{ INPUT_HEAD_REF: '--output=injected' }, /Git ref/],
    [{ INPUT_PREVIEW_BASE_URL: 'javascript:alert(1)' }, /preview-base-url/],
    [{ INPUT_COMMENT_ID: '--><script>' }, /comment-id/],
    [{ INPUT_FAIL_ON_DRIFT: 'tru' }, /fail-on-drift/],
    [{ INPUT_LANGUAGE: '../../other' }, /language/],
    [{ INPUT_MODE: 'review' }, /mode/],
    [{ INPUT_THEME: 'contrast' }, /theme/],
    [{ INPUT_PRESET: 'invalid' }, /preset/],
    [{ INPUT_BASE_DIAGRAM: 'before.json' }, /head-diagram/],
  ]) assert.throws(() => inputs([], values), expected);
});

test('untrusted paths, ref expressions and event payloads fail without commands, credentials or writes', t => {
  const { root, write, run } = workspace(t);
  const env = { INPUT_GITHUB_TOKEN: 'fixture-only' };
  write('event.json', '{broken "fixture-only"');
  const bad = [
    [{ INPUT_DIAGRAM_PATH: '../outside.json' }, /diagram-path/],
    [{ INPUT_BASE_REF: 'HEAD; touch injected' }, /Git ref/],
    [{ GITHUB_EVENT_PATH: path.join(root, 'event.json') }, /GITHUB_EVENT_PATH/],
  ];
  for (const [values, expected] of bad) {
    const result = run({ ...env, ...values }, [], 1);
    assert.match(result.stderr, expected);
    assert.doesNotMatch(result.stdout + result.stderr, /fixture-only/);
    assert.deepEqual(result.values, {});
  }
  assert.ok(!fs.existsSync(path.join(root, 'injected')));
  assert.ok(!fs.existsSync(path.join(root, '.archify-action')));
  write('untrusted.json', JSON.stringify({ components: [{ brand: { url: 'https://example.invalid/' } }] }));
  const blocked = run({ INPUT_BASE_DIAGRAM: 'untrusted.json', INPUT_HEAD_DIAGRAM: 'untrusted.json' }, [], 1);
  assert.match(blocked.stderr, /Remote brand capture is disabled/);
  assert.doesNotMatch(blocked.stderr, /example\.invalid/);
});

test('linked workspace paths and unrelated artifacts are preserved', t => {
  const { root, write, read, run } = workspace(t);
  write('real/base.json', fixture('base'));
  fs.symlinkSync(path.join(root, 'real'), path.join(root, 'link'), 'junction');
  const pair = { INPUT_BASE_DIAGRAM: 'real/base.json', INPUT_HEAD_DIAGRAM: 'real/base.json' };
  assert.match(run({ ...pair, INPUT_BASE_DIAGRAM: 'link/base.json' }, [], 1).stderr, /Symbolic links/);
  assert.match(run({ ...pair, INPUT_ARTIFACT_DIR: 'link/out' }, [], 1).stderr, /Symbolic links/);
  assert.ok(!fs.existsSync(path.join(root, 'real/out')));
  write('.archify-action/comment.md', 'preserve this');
  assert.match(run(pair, [], 1).stderr, /dedicated empty/);
  assert.equal(read('.archify-action/comment.md'), 'preserve this');
});
