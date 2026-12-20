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
import { renderReport } from '../integrations/github-action/lib/report.mjs';
import { publish, publishDeltaArtifacts } from '../integrations/github-action/run.mjs';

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
    mode: 'auto', preset: 'classic', theme: 'both', 'comment-pr': 'true', 'publish-pr-artifacts': 'auto',
    'fail-on-drift': 'false', 'artifact-dir': '.archify-action', language: 'ts', 'comment-id': 'architecture',
  };
  for (const name of [...Object.keys(defaults), 'base-diagram', 'head-diagram', 'base-ref', 'head-ref',
    'diagram-path', 'analysis-path', 'preview-base-url', 'github-token']) {
    const field = metadata.inputs[name];
    assert.ok(field.description && !field.required, name);
    assert.equal(field.default, defaults[name]);
    assert.equal(step.env[`INPUT_${name.toUpperCase().replaceAll('-', '_')}`], `\${{ inputs.${name} }}`);
  }
  for (const name of ['summary-markdown', 'artifact-html', 'svg-light', 'svg-dark', 'receipt-json',
    'has-changes', 'drift-status', 'pr-artifacts-published', 'pr-artifact-urls']) {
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
  assert.doesNotMatch(html, /class="snapshot-frame"|<iframe\b[^>]*\bsrcdoc\s*=/i);
  assert.ok(Buffer.byteLength(html, 'utf8') < 1_000_000, `Expected lightweight delta HTML, got ${Buffer.byteLength(html, 'utf8')} bytes`);
  assert.equal(values['pr-artifacts-published'], 'false');
  assert.equal(values['pr-artifact-urls'], '[]');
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
  assert.equal(values['pr-artifacts-published'], 'false');
  assert.equal(values['pr-artifact-urls'], '[]');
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
    [{ INPUT_PUBLISH_PR_ARTIFACTS: 'maybe' }, /publish-pr-artifacts/],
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

test('PR Artifacts publisher enforces gating, SHA-256 integrity, mixed filtering, naming, throttling short-circuit, and report rendering', async t => {
  const { root, write } = workspace(t);
  const headSha = '0123456789abcdef0123456789abcdef01234567';
  const token = 'ghs_super_secret_action_token';
  const lightweightHtml = '<!doctype html><html><body><section class="canvas" data-view="delta"><svg></svg></section></body></html>';
  const srcdocHtml = '<html><body><iframe class="snapshot-frame" srcdoc="heavy"></iframe></body></html>';
  const tamperedHtml = '<html><body>SECRET_CAPTURED_SOURCE</body></html>';
  const identity = body => ({ sha256: sha256(body), bytes: Buffer.byteLength(body, 'utf8') });
  const makeDiagram = (html = 'delta.html', overrides = {}) => ({
    html,
    hasChanges: true,
    comparison: { ok: true, command: 'compare', artifact: identity(lightweightHtml) },
    drift: [],
    svg: { light: { path: 'architecture-light.svg' } },
    ...overrides,
  });

  write('delta.html', lightweightHtml);
  write('delta-2.html', lightweightHtml);
  write('delta-3.html', srcdocHtml);
  write('delta-4.html', tamperedHtml);
  write('analysis-run/workbench.html', tamperedHtml);
  fs.symlinkSync(path.join(root, 'delta.html'), path.join(root, 'delta-5.html'));

  const requests = [];
  let responder = async (_req, _body, index) => ({
    status: 201,
    json: {
      id: 40 + index,
      number: index,
      html_url: `https://github.com/example/project/pull/23/artifacts/${index}`,
    },
  });

  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : null;
    requests.push({ method: req.method, path: req.url, headers: req.headers, body });
    const reply = await responder(req, body, requests.length);
    res.writeHead(reply.status, { 'Content-Type': 'application/json', ...(reply.headers || {}) });
    res.end(JSON.stringify(reply.json));
  });
  server.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const loopbackBase = `http://127.0.0.1:${server.address().port}`;
  const fetchImpl = (url, init) => {
    const parsed = new URL(url);
    assert.equal(parsed.origin, 'https://api.github.com');
    return fetch(`${loopbackBase}${parsed.pathname}${parsed.search}`, init);
  };

  const makeLogger = () => {
    const warnings = [];
    const errors = [];
    return {
      warnings,
      errors,
      warn: msg => warnings.push(msg),
      error: msg => errors.push(msg),
    };
  };

  const baseEnv = () => ({
    GITHUB_ACTIONS: 'true',
    GITHUB_EVENT_NAME: 'pull_request',
    GITHUB_REPOSITORY: 'example/project',
    INPUT_GITHUB_TOKEN: token,
    ARCHIFY_GITHUB_TOKEN: 'ambient-must-not-be-used',
  });
  const baseEvent = () => ({
    pull_request: {
      number: 23,
      head: { sha: headSha, repo: { full_name: 'example/project', fork: false } },
      base: { repo: { full_name: 'example/project' } },
      user: { login: 'alice' },
    },
  });
  const makeReport = (overrides = {}) => ({
    schemaVersion: 1,
    command: 'archify-action',
    archifyVersion: '1.0.0',
    mode: 'compare',
    preset: 'classic',
    theme: 'both',
    pins: { base: 'a'.repeat(40), head: headSha },
    hasChanges: true,
    driftStatus: 'drift',
    diagrams: [makeDiagram()],
    analysis: null,
    blindSpots: [],
    claims: {
      checksTouched: 'not_applicable',
      runtime: 'unknown',
      diagram: 'pass',
      analysis: 'not_applicable',
    },
    ...overrides,
  });

  // 1. Default single diagram uses documented PR-local `number` URL (not DB `id`) and renders sticky comment hook.
  {
    responder = async () => ({ status: 201, json: { id: 42, number: 7 } });
    const logger = makeLogger();
    const env = baseEnv();
    const config = inputs([], env);
    const report = makeReport();
    const outcome = await publishDeltaArtifacts(config, baseEvent(), env, report, root, null, { fetchImpl, logger });
    assert.equal(outcome.published.length, 1);
    assert.equal(outcome.published[0].name, 'archify-delta');
    assert.equal(outcome.published[0].id, 42);
    assert.equal(outcome.published[0].number, 7);
    assert.equal(outcome.published[0].htmlUrl, 'https://github.com/example/project/pull/23/artifacts/7');
    assert.equal(requests.at(-1).method, 'PUT');
    assert.equal(requests.at(-1).path, '/repos/example/project/pulls/23/artifacts/archify-delta');
    assert.equal(requests.at(-1).headers.authorization, `Bearer ${token}`);
    assert.equal(requests.at(-1).headers['x-github-api-version'], '2022-11-28');
    assert.deepEqual(requests.at(-1).body, {
      type: 'embedded_html',
      body: lightweightHtml,
      commit_oid: headSha,
    });
    assert.equal(logger.warnings.length, 0);
    assert.equal(logger.errors.length, 0);

    const reportWithArtifact = { ...report, prArtifacts: outcome.published, diagrams: [] };
    const md = renderReport(reportWithArtifact, config, '', { prArtifactTarget: outcome.target });
    assert.match(md, /### Interactive Delta Review/);
    assert.match(md, /\[`archify-delta`\]\(https:\/\/github\.com\/example\/project\/pull\/23\/artifacts\/7\)/);
    assert.match(md, /Requires the GitHub Pull Request Artifacts preview\./);
    assert.doesNotMatch(md, /\b(?:SAFE|LOW RISK|MEDIUM RISK|HIGH RISK)\b/);

    // Without validated target or with empty list, the section is omitted entirely.
    assert.doesNotMatch(renderReport(reportWithArtifact, config, ''), /Interactive Delta Review/);
    assert.doesNotMatch(renderReport({ ...reportWithArtifact, prArtifacts: [] }, config, '', { prArtifactTarget: outcome.target }), /Interactive Delta Review/);
  }

  // 2. Collision-free namespaced custom comment-id (`archify-delta-id-<sanitized|custom>-<6hex>`, `-d<n>` for multi).
  {
    const shortHash = value => sha256(value).slice(0, 6);
    responder = async (_req, _body, index) => ({ status: 201, json: { id: 100 + index, number: index } });
    const beforeCount = requests.length;
    const env = { ...baseEnv(), INPUT_COMMENT_ID: 'API_Service' };
    const config = inputs([], env);
    const report = makeReport({
      diagrams: [makeDiagram('delta.html'), makeDiagram('delta-2.html')],
    });
    const outcome = await publishDeltaArtifacts(config, baseEvent(), env, report, root, null, { fetchImpl, logger: makeLogger() });
    const serviceHash = shortHash('API_Service');
    assert.deepEqual(outcome.published.map(item => item.name), [
      `archify-delta-id-api_service-${serviceHash}-d1`,
      `archify-delta-id-api_service-${serviceHash}-d2`,
    ]);
    assert.equal(requests.length - beforeCount, 2);

    const distinctNames = new Set();
    for (const [commentId, diagrams, expected] of [
      ['api', [makeDiagram('delta.html'), makeDiagram('delta-2.html')], [`archify-delta-id-api-${shortHash('api')}-d1`, `archify-delta-id-api-${shortHash('api')}-d2`]],
      ['api-1', [makeDiagram('delta.html')], [`archify-delta-id-api-1-${shortHash('api-1')}`]],
      ['API', [makeDiagram('delta.html')], [`archify-delta-id-api-${shortHash('API')}`]],
      ['_', [makeDiagram('delta.html')], [`archify-delta-id-custom-${shortHash('_')}`]],
      ['.', [makeDiagram('delta.html')], [`archify-delta-id-custom-${shortHash('.')}`]],
    ]) {
      const idEnv = { ...baseEnv(), INPUT_COMMENT_ID: commentId };
      const idOutcome = await publishDeltaArtifacts(inputs([], idEnv), baseEvent(), idEnv, makeReport({ diagrams }), root, null, { fetchImpl, logger: makeLogger() });
      const names = idOutcome.published.map(item => item.name);
      assert.deepEqual(names, expected);
      for (const name of names) {
        assert.notEqual(name, 'archify-delta');
        assert.ok(!distinctNames.has(name), `Collision detected for comment-id "${commentId}": ${name}`);
        distinctNames.add(name);
      }
    }
  }

  // 3. Mixed run publishes only changed, successfully exported comparisons (never unchanged, failed SVG, add, or remove).
  {
    const beforeCount = requests.length;
    const mixedReport = makeReport({
      analysis: { changedSources: 2 },
      diagrams: [
        makeDiagram('delta.html', { hasChanges: false }),
        makeDiagram('delta-2.html', { hasChanges: true }),
        makeDiagram('delta.html', { hasChanges: true, svg: {} }),
        makeDiagram('delta.html', { hasChanges: true, failure: { command: 'export-svg' } }),
        { basePath: null, headPath: 'added.architecture.json', hasChanges: true, drift: [], svg: { light: { path: 'architecture-5-light.svg' } } },
        { basePath: 'removed.architecture.json', headPath: null, hasChanges: true, drift: ['Tracked diagram removed'], svg: {} },
      ],
    });
    const logger = makeLogger();
    const env = baseEnv();
    const outcome = await publishDeltaArtifacts(inputs([], env), baseEvent(), env, mixedReport, root, null, { fetchImpl, logger });
    assert.equal(requests.length - beforeCount, 1);
    assert.equal(outcome.published.length, 1);
    assert.equal(outcome.published[0].name, 'archify-delta');
    assert.equal(outcome.published[0].path, 'delta-2.html');
  }

  // 4. comment-pr: 'false' with publish-pr-artifacts: 'auto' still reuses the same-repo gate,
  //    and degrades gracefully instead of aborting when target validation fails.
  {
    const beforeCount = requests.length;
    const env = { ...baseEnv(), INPUT_COMMENT_PR: 'false' };
    const config = inputs([], env);
    const outcome = await publishDeltaArtifacts(config, baseEvent(), env, makeReport(), root, null, { fetchImpl, logger: makeLogger() });
    assert.equal(outcome.published.length, 1);
    assert.equal(requests.length - beforeCount, 1);

    const invalidApiLogger = makeLogger();
    const invalidApiEnv = { ...baseEnv(), INPUT_COMMENT_PR: 'false', GITHUB_API_URL: 'http://insecure.example/api/v3' };
    const degraded = await publishDeltaArtifacts(inputs([], invalidApiEnv), baseEvent(), invalidApiEnv, makeReport(), root, null, { fetchImpl, logger: invalidApiLogger });
    assert.deepEqual(degraded.published, []);
    assert.equal(degraded.target, null);
    assert.ok(invalidApiLogger.warnings.some(line => /target validation failed/.test(line)));
  }

  // 5. All gating, SHA-256 integrity, symlink, and zero-source boundaries issue zero HTTP requests.
  {
    const beforeCount = requests.length;
    const cases = [
      { env: { ...baseEnv(), INPUT_PUBLISH_PR_ARTIFACTS: 'false' } },
      { args: ['--dry-run'] },
      { report: makeReport({ hasChanges: false }) },
      { event: { pull_request: { ...baseEvent().pull_request, head: { sha: headSha, repo: { full_name: 'example/project', fork: true } } } } },
      { event: { pull_request: { ...baseEvent().pull_request, head: { sha: headSha, repo: { full_name: 'attacker/fork', fork: false } } } } },
      { env: { ...baseEnv(), GITHUB_EVENT_NAME: 'pull_request_target' } },
      { event: { pull_request: { ...baseEvent().pull_request, user: { login: 'dependabot[bot]' } } } },
      { env: { ...baseEnv(), INPUT_GITHUB_TOKEN: '' } },
      { env: { ...baseEnv(), INPUT_GITHUB_TOKEN: 'bad\ntoken' } },
      { report: makeReport({ pins: { base: 'a'.repeat(40), head: 'not-a-sha' } }), event: { pull_request: { ...baseEvent().pull_request, head: { repo: { full_name: 'example/project', fork: false } } } } },
      // Code Analysis workbench HTML must never be uploaded.
      { report: makeReport({ mode: 'code-analysis', diagrams: [], analysis: { changedSources: 1 } }) },
      { report: makeReport({ diagrams: [makeDiagram('analysis-run/workbench.html', { comparison: { ok: true, command: 'compare', artifact: identity(tamperedHtml) } })] }) },
      // Tampered delta.html (byte length or SHA-256 mismatch) must be rejected before upload.
      { report: makeReport({ diagrams: [makeDiagram('delta-4.html', { comparison: { ok: true, command: 'compare', artifact: identity(lightweightHtml) } })] }), warn: /byte length|SHA-256/ },
      { report: makeReport({ diagrams: [makeDiagram('delta-4.html', { comparison: { ok: true, command: 'compare', artifact: { sha256: '0'.repeat(64), bytes: Buffer.byteLength(tamperedHtml, 'utf8') } } })] }), warn: /SHA-256/ },
      // Missing, zero, or negative receipt byte length must be rejected.
      { report: makeReport({ diagrams: [makeDiagram('delta.html', { comparison: { ok: true, command: 'compare', artifact: { sha256: sha256(lightweightHtml) } } })] }), warn: /positive byte length/ },
      { report: makeReport({ diagrams: [makeDiagram('delta.html', { comparison: { ok: true, command: 'compare', artifact: { sha256: sha256(lightweightHtml), bytes: 0 } } })] }), warn: /positive byte length/ },
      { report: makeReport({ diagrams: [makeDiagram('delta.html', { comparison: { ok: true, command: 'compare', artifact: { sha256: sha256(lightweightHtml), bytes: -5 } } })] }), warn: /positive byte length/ },
      // Missing receipt SHA-256 or symlinked delta HTML must be rejected.
      { report: makeReport({ diagrams: [makeDiagram('delta.html', { comparison: { ok: true, command: 'compare', artifact: {} } })] }), warn: /valid SHA-256/ },
      { report: makeReport({ diagrams: [makeDiagram('delta-5.html')] }), warn: /single-link regular file/ },
      // Safety net against embedded srcdoc snapshot iframes even when receipt hash matches.
      { report: makeReport({ diagrams: [makeDiagram('delta-3.html', { comparison: { ok: true, command: 'compare', artifact: identity(srcdocHtml) } })] }), warn: /embedded snapshot iframes/ },
    ];
    for (const item of cases) {
      const env = item.env || baseEnv();
      const config = inputs(item.args || [], env);
      const logger = makeLogger();
      const outcome = await publishDeltaArtifacts(
        config,
        item.event || baseEvent(),
        env,
        item.report || makeReport(),
        root,
        null,
        { fetchImpl, logger },
      );
      assert.deepEqual(outcome.published, []);
      if (item.warn) {
        assert.equal(logger.warnings.length, 1);
        assert.match(logger.warnings[0], item.warn);
      }
    }
    assert.equal(requests.length, beforeCount, 'Blocked cases must make zero HTTP requests');
  }

  // 6. Fail-open degradation + token redaction + endpoint-wide short-circuit (403/404/429) and batch timeout budget.
  {
    const multiReport = makeReport({ diagrams: [makeDiagram('delta.html'), makeDiagram('delta-2.html')] });
    for (const [reply, expectedCalls, expectedPattern] of [
      [{ status: 403, json: { message: `Forbidden for ${token}` } }, 1, /stopped remaining/],
      [{ status: 404, json: { message: 'Not Found' } }, 1, /stopped remaining/],
      [{ status: 429, headers: { 'Retry-After': '12' }, json: { message: 'Rate limited' } }, 1, /retryAfter=12s/],
    ]) {
      const beforeCount = requests.length;
      responder = async () => reply;
      const logger = makeLogger();
      const env = baseEnv();
      const outcome = await publishDeltaArtifacts(inputs([], env), baseEvent(), env, multiReport, root, null, { fetchImpl, logger });
      assert.deepEqual(outcome.published, []);
      assert.equal(requests.length - beforeCount, expectedCalls);
      assert.equal(logger.errors.length, 0);
      assert.match(logger.warnings.join('\n'), expectedPattern);
      assert.doesNotMatch(logger.warnings.join('\n'), new RegExp(token));
    }

    const beforeBudget = requests.length;
    const realNow = Date.now;
    let clockOffset = 0;
    const budgetFetch = async (url, init) => {
      const response = await fetchImpl(url, init);
      clockOffset = 60_000;
      return response;
    };
    responder = async () => ({ status: 201, json: { id: 1, number: 1 } });
    const budgetLogger = makeLogger();
    const budgetEnv = baseEnv();
    Date.now = () => realNow() + clockOffset;
    let budgetOutcome;
    try {
      budgetOutcome = await publishDeltaArtifacts(
        inputs([], budgetEnv),
        baseEvent(),
        budgetEnv,
        multiReport,
        root,
        null,
        { fetchImpl: budgetFetch, logger: budgetLogger, batchTimeoutMs: 45_000 },
      );
    } finally {
      Date.now = realNow;
    }
    assert.equal(requests.length - beforeBudget, 1);
    assert.equal(budgetOutcome.published.length, 1);
    assert.match(budgetLogger.warnings.join('\n'), /batch budget/);

    for (const next of [
      async () => ({ status: 422, json: { errors: [{ field: 'body', code: 'too_long' }], message: 'Artifact body is too long' } }),
      async () => ({ status: 502, json: { message: 'Bad Gateway' } }),
      async () => ({ status: 201, json: { id: 99, number: 99, html_url: 'https://evil.example/pull/23/artifacts/99' } }),
    ]) {
      responder = next;
      const logger = makeLogger();
      const env = baseEnv();
      const outcome = await publishDeltaArtifacts(inputs([], env), baseEvent(), env, makeReport(), root, null, { fetchImpl, logger });
      assert.deepEqual(outcome.published, []);
      assert.equal(logger.warnings.length, 1);
      assert.equal(logger.errors.length, 0);
      assert.doesNotMatch(logger.warnings.join('\n'), new RegExp(token));
    }

    const netLogger = makeLogger();
    const env = baseEnv();
    const netOutcome = await publishDeltaArtifacts(
      inputs([], env),
      baseEvent(),
      env,
      makeReport(),
      root,
      null,
      { fetchImpl: async () => { throw new Error(`socket failed with ${token}`); }, logger: netLogger },
    );
    assert.deepEqual(netOutcome.published, []);
    assert.equal(netLogger.warnings.length, 1);
    assert.doesNotMatch(netLogger.warnings.join('\n'), new RegExp(token));
  }

  // 7. Immutable type conflict (422, degradable: false) logs clear diagnostic without throwing.
  {
    responder = async () => ({ status: 422, json: { message: 'Artifact type is immutable and cannot be changed' } });
    const strictLogger = makeLogger();
    const strictEnv = { ...baseEnv(), INPUT_PUBLISH_PR_ARTIFACTS: 'true' };
    const strictOutcome = await publishDeltaArtifacts(inputs([], strictEnv), baseEvent(), strictEnv, makeReport(), root, null, { fetchImpl, logger: strictLogger });
    assert.deepEqual(strictOutcome.published, []);
    assert.equal(strictLogger.errors.length, 1);
    assert.match(strictLogger.errors[0], /type-conflict/);

    const autoLogger = makeLogger();
    const autoEnv = baseEnv();
    const autoOutcome = await publishDeltaArtifacts(inputs([], autoEnv), baseEvent(), autoEnv, makeReport(), root, null, { fetchImpl, logger: autoLogger });
    assert.deepEqual(autoOutcome.published, []);
    assert.equal(autoLogger.warnings.length, 1);
    assert.match(autoLogger.warnings[0], /type-conflict/);
  }

  // 8. Workflow output never copies rejected or post-verification-tampered HTML.
  {
    const svgBody = '<svg xmlns="http://www.w3.org/2000/svg"></svg>';
    const tempDir = path.join(root, 'wf-temp');
    const outDir = path.join(root, 'wf-out');
    fs.mkdirSync(tempDir, { recursive: true });
    fs.writeFileSync(path.join(tempDir, 'architecture-light.svg'), svgBody);

    const wfEnv = { ...baseEnv(), GITHUB_WORKSPACE: root, INPUT_ARTIFACT_DIR: 'wf-out' };
    const wfConfig = inputs([], wfEnv);
    const makeWfReport = artifact => makeReport({
      diagrams: [{
        html: 'delta.html',
        hasChanges: true,
        comparison: { ok: true, command: 'compare', artifact },
        drift: [],
        svg: { light: { path: 'architecture-light.svg', ...identity(svgBody) } },
      }],
    });

    // Tampered before PR publish -> both PR upload and workflow publish reject, leaving outDir empty.
    fs.writeFileSync(path.join(tempDir, 'delta.html'), tamperedHtml);
    const preReport = makeWfReport(identity(lightweightHtml));
    const preOutcome = await publishDeltaArtifacts(wfConfig, baseEvent(), wfEnv, preReport, tempDir, null, { fetchImpl, logger: makeLogger() });
    assert.deepEqual(preOutcome.published, []);
    assert.ok(preOutcome.rejectedFiles.has('delta.html'));
    assert.throws(() => publish(wfConfig, tempDir, preReport, '# report', preOutcome), /rejected artifact delta\.html/);
    assert.equal(fs.existsSync(path.join(outDir, 'delta.html')), false);

    // Tampered after PR verification -> workflow publish writes the exact verified in-memory bytes.
    responder = async () => ({ status: 201, json: { id: 55, number: 5 } });
    fs.writeFileSync(path.join(tempDir, 'delta.html'), lightweightHtml);
    const postReport = makeWfReport(identity(lightweightHtml));
    const postOutcome = await publishDeltaArtifacts(wfConfig, baseEvent(), wfEnv, postReport, tempDir, null, { fetchImpl, logger: makeLogger() });
    assert.equal(postOutcome.published.length, 1);
    fs.writeFileSync(path.join(tempDir, 'delta.html'), tamperedHtml);
    publish(wfConfig, tempDir, postReport, '# report', postOutcome);
    assert.equal(fs.readFileSync(path.join(outDir, 'delta.html'), 'utf8'), lightweightHtml);
    assert.doesNotMatch(fs.readFileSync(path.join(outDir, 'delta.html'), 'utf8'), /SECRET_CAPTURED_SOURCE/);

    // Invalid (missing/zero/negative) bytes are rejected by workflow publish too.
    const badOutDir = path.join(root, 'wf-bad-out');
    const badConfig = inputs([], { ...wfEnv, INPUT_ARTIFACT_DIR: 'wf-bad-out' });
    fs.writeFileSync(path.join(tempDir, 'delta.html'), lightweightHtml);
    for (const badBytes of [undefined, 0, -1]) {
      const badReport = makeWfReport({ sha256: sha256(lightweightHtml), bytes: badBytes });
      assert.throws(() => publish(badConfig, tempDir, badReport, '# report'), /positive byte length/);
      assert.equal(fs.existsSync(path.join(badOutDir, 'delta.html')), false);
    }
  }
});

test('checks run outside analysis scope, and strict blocking still publishes a diagram-only exemption', t => {
  const { write, commit, run } = repository(t);
  write('test/guard.js', 'test("contract", fn)');
  commit('base');
  write('test/guard.js', 'test.skip("contract", fn)');
  write('app.architecture.json', fixture('head'));
  const head = commit('head');
  write('event.json', JSON.stringify({ pull_request: { body: 'pr-diagram: exempt — diagram unchanged' } }));
  const env = { INPUT_BASE_REF: 'base', INPUT_HEAD_REF: head, GITHUB_EVENT_PATH: 'event.json' };
  const advisory = run(env);
  assert.equal(advisory.receipt.driftStatus, 'needs-check-review');
  assert.equal(advisory.receipt.humanDisposition.status, 'human_skipped');
  assert.deepEqual(advisory.receipt.diagrams, []);
  assert.equal(advisory.receipt.claims.checksTouched, 'fail');
  assert.doesNotMatch(advisory.markdown, /✅ Clean/);
  assert.match(advisory.markdown, /Checks Touched · BLOCK/);
  const strict = run({ ...env, INPUT_FAIL_ON_DRIFT: 'true' }, [], 1);
  assert.equal(strict.values['drift-status'], 'needs-check-review');
});

test('pre-existing opaque imports prevent a clean badge, new ones require review', t => {
  const { write, commit, run } = repository(t);
  write('src/x.ts', 'export async function load(name: string) { return import(name); }');
  commit('base');
  write('src/x.ts', 'export async function load(name: string) { return import(name); }\nexport const x = 1;');
  commit('feature');
  const result = run({ INPUT_ANALYSIS_PATH: 'src' });
  assert.equal(result.receipt.driftStatus, 'clean-with-blind-spots');
  assert.ok(result.receipt.analysis.coverage.unresolved.opaque);
  assert.doesNotMatch(result.markdown, /✅ Clean/);
  write('src/x.ts', 'export const load = name => require(name);');
  commit('added');
  assert.equal(run({}).receipt.driftStatus, 'needs-check-review');
});

test('head opt-out keeps receipt provenance without feedback links', t => {
  const { write, run } = workspace(t);
  const diagram = JSON.parse(fixture('head'));
  diagram.meta.feedback_links = false;
  write('before.json', fixture('base'));
  write('after.json', JSON.stringify(diagram));
  const result = run({ INPUT_BASE_DIAGRAM: 'before.json', INPUT_HEAD_DIAGRAM: 'after.json' });
  assert.doesNotMatch(result.markdown, /archify\.si|github\.com\/tt-a1i\/archify/);
  assert.match(result.markdown, /receipt\.json/);
});

test('strict mode still fails on source parse errors while keeping driftStatus clean-with-blind-spots', t => {
  const { write, commit, run } = repository(t);
  write('src/valid.ts', 'export const ok = 1;\n');
  commit('base');
  write('src/broken.ts', 'export function broken( { return 1;\n');
  const head = commit('broken');
  const advisory = run({ INPUT_ANALYSIS_PATH: 'src', INPUT_BASE_REF: 'base', INPUT_HEAD_REF: head });
  assert.equal(advisory.receipt.driftStatus, 'clean-with-blind-spots');
  assert.ok(advisory.receipt.analysis.coverage.files.parseErrors.length > 0);
  const strict = run({ INPUT_ANALYSIS_PATH: 'src', INPUT_BASE_REF: 'base', INPUT_HEAD_REF: head, INPUT_FAIL_ON_DRIFT: 'true' }, [], 1);
  assert.equal(strict.values['drift-status'], 'clean-with-blind-spots');
  assert.equal(strict.receipt.strictFailed, true);
});
