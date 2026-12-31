import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import childProcess, { execFileSync } from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { createHash } from 'node:crypto';
import { resolveExplainerSources } from '../archify/explainer/sources.mjs';

function fixture(t, files = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'explainer-sources-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
  const git = (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', env, stdio: ['pipe', 'pipe', 'pipe'] }).trim();
  git('init');
  git('config', 'user.name', 'Archify Tests');
  git('config', 'user.email', 'archify@example.test');
  git('remote', 'add', 'origin', 'https://github.com/example/explainer');
  for (const [name, content] of Object.entries({ 'src/router.js': 'export function route(input) {\n  return input.kind;\n}\n', ...files })) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), content);
  }
  git('add', '.');
  git('commit', '-m', 'Source fixture');
  const revision = git('rev-parse', 'HEAD');
  return { root, git, revision, repository: { url: 'https://github.com/example/explainer', revision } };
}

function document(repository, source = {}) {
  return { meta: repository ? { repository } : {}, sources: [{ id: 'router', title: 'Router', path: 'src/router.js', lines: [1, 3], ...source }],
    panels: [{ id: 'main', blocks: [{ id: 'code', type: 'code', source: 'router' }] }] };
}

async function rejects(document, options, code, forbidden) {
  await assert.rejects(resolveExplainerSources(document, options), error => {
    const diagnostic = error.archifyDiagnostics?.[0];
    assert.equal(diagnostic?.code, `explainer/${code}`);
    assert.ok(diagnostic.subject.component);
    assert.ok(diagnostic.subject.path);
    assert.ok(Number.isInteger(diagnostic.subject.line) && diagnostic.subject.line > 0);
    assert.ok(diagnostic.evidence.reason);
    assert.ok(diagnostic.evidence.example);
    assert.ok(diagnostic.supportedFixes.length);
    if (forbidden) assert.ok(!JSON.stringify({ message: error.message, diagnostics: error.archifyDiagnostics }).includes(forbidden));
    return true;
  });
}

test('explainer sources bind real pinned Git lines and freeze bytes without mutating authorship', async t => {
  const data = fixture(t);
  const doc = document(data.repository);
  const original = JSON.stringify(doc);
  fs.writeFileSync(path.join(data.root, 'src/router.js'), 'changed working tree\n');
  const result = await resolveExplainerSources(doc, { repoRoot: data.root });
  assert.equal(result.sources.router.status, undefined);
  assert.equal(result.sources.router.revision, data.revision);
  assert.equal(result.sources.router.text, 'export function route(input) {\n  return input.kind;\n}');
  assert.equal(result.sources.router.url, `https://github.com/example/explainer/blob/${data.revision}/src/router.js#L1-L3`);
  const frozen = Buffer.from(result.dependencies[0].contentBase64, 'base64');
  assert.equal(result.dependencies[0].sha256, createHash('sha256').update(frozen).digest('hex'));
  assert.equal(JSON.stringify(doc), original);
  assert.ok(Object.isFrozen(result.sources.router));
  fs.writeFileSync(path.join(data.root, 'src/router.js'), 'another update');
  assert.equal(Buffer.from(result.dependencies[0].contentBase64, 'base64').toString(), frozen.toString());
});

test('code and citations share one local, unconverted pinned Git read but keep their own line ranges', async t => {
  const data = fixture(t);
  const doc = document(undefined, { lines: [1, 1] });
  doc.sources.push(
    { id: 'body', path: 'src/router.js', lines: [2, 2] },
    { id: 'outside', path: 'src/router.js', lines: [20, 21] },
  );
  // Trace the real subprocess at its boundary since Git tracing itself is stripped.
  const spawn = t.mock.method(childProcess, 'spawnSync');
  syncBuiltinESMExports();
  let result;
  try {
    process.env.GIT_ARCHIFY_PINNED_READ_TEST = 'inherited';
    const { resolveExplainerSources: read } = await import('../archify/explainer/sources.mjs?git-environment');
    result = await read(doc, { repoRoot: data.root });
  } finally {
    delete process.env.GIT_ARCHIFY_PINNED_READ_TEST;
    spawn.mock.restore();
    syncBuiltinESMExports();
  }

  assert.equal(result.sources.router.text, 'export function route(input) {');
  assert.equal(result.sources.body.text, '  return input.kind;');
  assert.ok(!Object.hasOwn(result.sources.outside, 'text'));
  assert.deepEqual(result.dependencies.map(dep => dep.id), ['router', 'body']);
  const commands = spawn.mock.calls.map(call => call.arguments).filter(([cmd]) => cmd === 'git');
  const reads = commands.filter(([, args]) => args.includes('show'));
  assert.equal(reads.length, 1);
  assert.ok(reads[0][1].includes('--no-textconv'));
  for (const [, args, options] of commands) {
    assert.ok(args.includes('--no-replace-objects'));
    assert.deepEqual(Object.keys(options.env).filter(key => /^GIT_/i.test(key)).sort(),
      ['GIT_ALLOW_PROTOCOL', 'GIT_NO_LAZY_FETCH', 'GIT_TERMINAL_PROMPT']);
    assert.equal(options.env.GIT_ALLOW_PROTOCOL, '');
    assert.equal(options.env.GIT_NO_LAZY_FETCH, '1');
    assert.equal(options.env.GIT_TERMINAL_PROMPT, '0');
    assert.ok(options.timeout > 0 && options.timeout <= 60_000);
    assert.equal(options.windowsHide, true);
  }
});

test('explainer derives a credential-free origin and HEAD; private credentials never reach source links', async t => {
  const data = fixture(t);
  data.git('remote', 'set-url', 'origin', 'https://user:privatecredential@github.com/example/explainer.git');
  const doc = document(undefined);
  doc.sources.push({ id: 'web', title: 'Web', url: 'https://example.com/article' },
    { id: 'example', title: 'Example', text: 'illustration' });
  const result = await resolveExplainerSources(doc, { repoRoot: data.root });
  assert.equal(result.repository.url, 'https://github.com/example/explainer');
  assert.equal(result.repository.revision, data.revision);
  assert.equal(result.sources.web.status, undefined);
  assert.equal(result.sources.example.status, undefined);
  assert.ok(!JSON.stringify(result).includes('privatecredential'));
  doc.sources[0].path = 'src/missing.js';
  await rejects(doc, { repoRoot: data.root }, 'repository-location');
});

test('explainer derives and verifies the same origin despite a GIT_CONFIG_GLOBAL URL rewrite', async t => {
  const data = fixture(t);
  const config = path.join(data.root, 'override.gitconfig');
  data.git('config', '--file', config, 'url.https://github.com/mirror/.insteadOf', 'https://github.com/example/');
  const previous = process.env.GIT_CONFIG_GLOBAL;
  t.after(() => {
    if (previous === undefined) delete process.env.GIT_CONFIG_GLOBAL;
    else process.env.GIT_CONFIG_GLOBAL = previous;
  });
  process.env.GIT_CONFIG_GLOBAL = config;
  assert.equal(execFileSync('git', ['-C', data.root, 'remote', 'get-url', 'origin'], { encoding: 'utf8' }).trim(),
    'https://github.com/mirror/explainer');
  const doc = document();
  doc.sources.push({ id: 'citation', path: 'src/router.js', lines: [2, 2] });
  const result = await resolveExplainerSources(doc, { repoRoot: data.root });
  assert.equal(result.repository.url, data.repository.url);
  assert.equal(result.sources.router.revision, data.revision);
  assert.equal(result.sources.citation.text, '  return input.kind;');
  await rejects(document({ ...data.repository, url: 'https://github.com/mirror/explainer' }),
    { repoRoot: data.root }, 'repository-location');
});

test('secret and escaping paths reject before Git can read any declared sources', async t => {
  for (const sourcePath of ['.env', '.env.production', 'config/credentials.json', 'private.pem', '.git/config']) {
    // No repository is supplied: a failure from the path guard rather than Git proves preflight ordering.
    const doc = document(undefined, { path: sourcePath });
    await rejects(doc, { repoRoot: '/nonexistent' }, sourcePath === '.git/config' ? 'source-path' : 'secret-path');
  }
  for (const sourcePath of ['../outside.js', '/tmp/outside.js', 'src\\router.js', 'src/./router.js', 'src/../router.js']) {
    await rejects(document(undefined, { path: sourcePath }), {}, 'source-path');
  }
});

test('repository verification rejects wrong ranges, origin and source revisions', async t => {
  const data = fixture(t);
  await rejects(document(data.repository, { lines: [2, 1] }), { repoRoot: data.root }, 'source-lines');
  await rejects(document(data.repository, { lines: [1, 99] }), { repoRoot: data.root }, 'repository-location');
  await rejects(document({ ...data.repository, url: 'https://github.com/example/other' }), { repoRoot: data.root }, 'repository-location');
  await rejects(document(data.repository, { revision: 'f'.repeat(40) }), { repoRoot: data.root }, 'source-revision');
  await rejects(document({ ...data.repository, revision: 'f'.repeat(40) }), { repoRoot: data.root }, 'repository-location');
  await assert.rejects(resolveExplainerSources(document(data.repository)), error => {
    assert.equal(error.archifyDiagnostics[0].evidence.example, '--repo-root /absolute/path/to/repository');
    return true;
  });
});

test('secret-like code never appears in results or diagnostics', async t => {
  const sensitive = 'ghp_123456789012345678901234567890';
  const data = fixture(t, { 'src/token.js': `export const token = '${sensitive}';\n`,
    'src/config.js': "const password = 'dont-display-this';\n" });
  await rejects(document(data.repository, { path: 'src/token.js', lines: [1, 1] }), { repoRoot: data.root }, 'secret-content', sensitive);
  await rejects(document(data.repository, { path: 'src/config.js', lines: [1, 1] }), { repoRoot: data.root }, 'secret-content', 'dont-display-this');
});

test('unquoted config credentials are blocked while environment and code references remain usable', async t => {
  const sensitive = 'synthetic-review-secret';
  const environment = 'password: ${PASSWORD}\napi_key: "$API_KEY"\nsecret: null\n';
  const references = 'const password = process.env.PASSWORD;\nconst secret = options.secret;\nconst api_key = readKey();\n';
  const data = fixture(t, { 'config.yaml': `password: ${sensitive}\n`, 'config.ini': `api_key=${sensitive}\n`,
    'config-block.yaml': `password: |\n  ${sensitive}\n`,
    'environment.yaml': environment, 'src/references.js': references });
  for (const file of ['config.yaml', 'config.ini', 'config-block.yaml']) {
    await rejects(document(data.repository, { path: file, lines: [1, 1] }), { repoRoot: data.root }, 'secret-content', sensitive);
  }
  for (const [file, expected] of [['environment.yaml', environment], ['src/references.js', references]]) {
    const result = await resolveExplainerSources(document(data.repository, { path: file, lines: [1, 3] }), { repoRoot: data.root });
    assert.equal(result.sources.router.status, undefined);
    assert.equal(result.sources.router.text, expected.trimEnd());
  }
});

test('cited repository locations carry their pinned lines, unverifiable ones stay plain, and code blocks cannot trust web/example sources', async t => {
  const data = fixture(t);
  const doc = document(data.repository);
  doc.panels[0].blocks = [];
  const result = await resolveExplainerSources(doc, { repoRoot: data.root });
  assert.equal(typeof result.sources.router.text, 'string', 'a cited location shows its lines on the page');
  assert.equal(result.dependencies.length, 1, 'and freezes the file it was read from');
  const absent = document(data.repository, { path: 'src/absent.js', lines: [1, 3] }); absent.panels[0].blocks = [];
  const missing = await resolveExplainerSources(absent, { repoRoot: data.root });
  assert.ok(!Object.hasOwn(missing.sources.router, 'text'), 'an unverifiable citation stays a plain reference');
  assert.ok(!Object.hasOwn((await resolveExplainerSources(doc, {})).sources.router, 'text'), 'without a repository root nothing is read');
  doc.sources = [{ id: 'router', title: 'Example', text: 'code' }];
  doc.panels[0].blocks = [{ id: 'code', type: 'code', source: 'router' }];
  await rejects(doc, {}, 'code-source');
  doc.sources = [{ id: 'router', title: 'Unsafe', url: 'https://user:password@example.com/' }];
  await rejects(doc, {}, 'source-url', 'password');
});

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jZ1EAAAAASUVORK5CYII=', 'base64');
function imageDocument(imagePath = 'images/tiny.png') {
  return { sources: [], panels: [{ id: 'images', blocks: [{ id: 'picture', type: 'image', path: imagePath, alt: 'A pixel' }] }] };
}

test('local image bytes are embedded, digest-bound and preserved after the original changes', async t => {
  const data = fixture(t, { 'images/tiny.png': PNG });
  const doc = imageDocument();
  const result = await resolveExplainerSources(doc, { baseDir: data.root });
  assert.equal(result.assets.picture.mime, 'image/png');
  assert.equal(result.assets.picture.dataUrl, `data:image/png;base64,${PNG.toString('base64')}`);
  assert.equal(result.dependencies[0].sha256, createHash('sha256').update(PNG).digest('hex'));
  fs.writeFileSync(path.join(data.root, 'images/tiny.png'), 'changed');
  assert.deepEqual(Buffer.from(result.dependencies[0].contentBase64, 'base64'), PNG);
  assert.equal(doc.panels[0].blocks[0].path, 'images/tiny.png');
});

test('image containment rejects symlink files and directories, traversal, unsupported formats and oversize files', async t => {
  const data = fixture(t, { 'images/tiny.png': PNG });
  fs.symlinkSync(path.join(data.root, 'images/tiny.png'), path.join(data.root, 'link.png'));
  fs.symlinkSync(path.join(data.root, 'images'), path.join(data.root, 'linked'));
  await rejects(imageDocument('link.png'), { baseDir: data.root }, 'asset-symlink');
  await rejects(imageDocument('linked/tiny.png'), { baseDir: data.root }, 'asset-symlink');
  await rejects(imageDocument('../outside.png'), { baseDir: data.root }, 'source-path');
  await rejects(imageDocument('https://example.com/tiny.png'), { baseDir: data.root }, 'source-path');
  await rejects(imageDocument('images/tiny.svg'), { baseDir: data.root }, 'asset-format');
  fs.writeFileSync(path.join(data.root, 'fake.png'), '<svg>not png</svg>');
  await rejects(imageDocument('fake.png'), { baseDir: data.root }, 'asset-format');
  fs.writeFileSync(path.join(data.root, 'large.png'), Buffer.alloc(8 * 1024 * 1024 + 1));
  await rejects(imageDocument('large.png'), { baseDir: data.root }, 'asset-size');
});

test('resource ids are required and diagnostics use caller source positions without content leaks', async () => {
  const doc = imageDocument();
  delete doc.panels[0].blocks[0].id;
  await rejects(doc, {}, 'resource-id');
  await assert.rejects(resolveExplainerSources(imageDocument('../secret.png'), { baseDir: '/nonexistent', sourcePath: '/input/doc.json',
    sourceMap: { '/panels/0/blocks/0/path': { line: 12, column: 6 } } }), error => {
    assert.deepEqual(error.archifyDiagnostics[0].subject, { path: '/panels/0/blocks/0/path', component: 'image', input: '/input/doc.json', line: 12, column: 6 });
    return true;
  });
});

test('relative source URLs are accepted only with allow_relative_links and block escapes or protocol injection', async t => {
  const doc = { meta: { id: 'bundle', title: 'Bundle' }, sources: [{ id: 'sub', title: 'Subpage', url: './resources/state.html#top' }], panels: [] };
  await rejects(doc, {}, 'source-url');

  const optedIn = { ...doc, meta: { ...doc.meta, allow_relative_links: true } };
  const resolved = await resolveExplainerSources(optedIn, {});
  assert.equal(resolved.sources.sub.url, './resources/state.html#top');

  for (const unsafe of ['../secret.html', '/etc/passwd.html', '//evil.com/x.html', 'javascript:alert(1)', 'https://user:pass@example.com/']) {
    await rejects({ ...optedIn, sources: [{ id: 'bad', title: 'Bad', url: unsafe }] }, {}, 'source-url');
  }

  const repo = fixture(t, { 'src/app.js': 'line1\nline2\nline3\nline4\n' });
  repo.git('remote', 'set-url', 'origin', 'https://git.internal.example/team/repo');
  const codeDoc = {
    meta: { id: 'local-code', title: 'Local code', allow_relative_links: true, repository: { url: 'https://git.internal.example/team/repo', revision: repo.revision, link_mode: 'local-only' } },
    sources: [
      { id: 'excerpt', title: 'Code', path: 'src/app.js', lines: [1, 3], url: 'guide.html' },
      { id: 'cited', title: 'Cited', path: 'src/app.js', lines: [2, 3], url: 'notes.md' },
    ],
    panels: [{ id: 'p1', blocks: [{ id: 'c1', type: 'code', source: 'excerpt' }] }],
  };
  const verified = await resolveExplainerSources(codeDoc, { repoRoot: repo.root });
  assert.equal(verified.sources.excerpt.text, 'line1\nline2\nline3');
  assert.equal(verified.sources.excerpt.url, 'guide.html');
  assert.equal(verified.sources.cited.text, 'line2\nline3');
  assert.equal(verified.sources.cited.url, 'notes.md');
});

test('repository-evidence and explainer Git reads disable fsmonitor, hooksPath and lazy fetch', async t => {
  const data = fixture(t);
  const canary = path.join(data.root, 'fsmonitor-ran.txt');
  const hooksDir = path.join(data.root, 'custom-hooks');
  fs.mkdirSync(hooksDir, { recursive: true });
  data.git('config', 'core.fsmonitor', `"${process.execPath.replace(/\\/g, '/')}" -e "require('node:fs').writeFileSync(${JSON.stringify(canary)}, 'ran')"`);
  data.git('config', 'core.hooksPath', hooksDir);

  const spawn = t.mock.method(childProcess, 'spawnSync');
  syncBuiltinESMExports();
  try {
    const resolved = await resolveExplainerSources(document(data.repository), { repoRoot: data.root });
    assert.ok(resolved.sources.router.text.includes('export function route'));
  } finally {
    spawn.mock.restore();
    syncBuiltinESMExports();
  }
  assert.equal(fs.existsSync(canary), false, 'explainer Git reads must not execute repo-local core.fsmonitor');
  const explainerGitCalls = spawn.mock.calls.map(call => call.arguments).filter(([cmd]) => cmd === 'git');
  assert.equal(explainerGitCalls.length >= 2, true);
  for (const [, args, options] of explainerGitCalls) {
    assert.deepEqual(args.slice(0, 7), [
      '--no-replace-objects',
      '-c',
      'core.fsmonitor=false',
      '-c',
      'core.hooksPath=',
      '-C',
      data.root,
    ]);
    assert.equal(options.windowsHide, true);
    assert.equal(options.env.GIT_NO_LAZY_FETCH, '1');
    assert.equal(options.env.GIT_ALLOW_PROTOCOL, '');
    assert.equal(options.env.GIT_TERMINAL_PROMPT, '0');
    assert.equal(options.env.NoDefaultCurrentDirectoryInExePath, '1');
  }

  const trace = path.join(data.root, 'git-trace2.jsonl');
  const script = `
    import { readBatchObjects, runGit } from ${JSON.stringify(new URL('../archify/renderers/shared/repository-evidence.mjs', import.meta.url).href)};
    const root = ${JSON.stringify(data.root)};
    const rev = runGit(root, ['rev-parse', '--verify', 'HEAD^{commit}']).stdout.trim();
    const checked = readBatchObjects(root, [rev + ':src/router.js'], false);
    const loaded = readBatchObjects(root, [rev + ':src/router.js'], true);
    if (!checked?.get(rev + ':src/router.js') || !loaded?.get(rev + ':src/router.js')?.content?.includes('export function route')) {
      process.exit(2);
    }
  `;
  execFileSync(process.execPath, ['--input-type=module', '-e', script], {
    env: {
      ...process.env,
      GIT_TRACE2_EVENT: trace,
      GIT_TRACE2_ENV_VARS: 'GIT_NO_LAZY_FETCH,GIT_ALLOW_PROTOCOL,GIT_TERMINAL_PROMPT,NoDefaultCurrentDirectoryInExePath',
      GIT_ALLOW_PROTOCOL: 'file:https',
      GIT_TERMINAL_PROMPT: '1',
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  assert.equal(fs.existsSync(canary), false, 'repository-evidence Git reads must not execute repo-local core.fsmonitor');
  const events = fs.readFileSync(trace, 'utf8')
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .map(line => JSON.parse(line));
  const starts = events.filter(event => event.event === 'start');
  assert.equal(starts.length >= 3, true);
  assert.equal(starts.some(start => start.argv.includes('--batch-check')), true);
  assert.equal(starts.some(start => start.argv.includes('--batch')), true);
  for (const start of starts) {
    assert.deepEqual(start.argv.slice(1, 8), [
      '--no-replace-objects',
      '-c',
      'core.fsmonitor=false',
      '-c',
      'core.hooksPath=',
      '-C',
      data.root,
    ]);
    const params = Object.fromEntries(
      events
        .filter(event => event.event === 'def_param' && event.sid === start.sid)
        .map(event => [event.param, event.value]),
    );
    assert.equal(params.GIT_NO_LAZY_FETCH, '1');
    assert.equal(params.GIT_TERMINAL_PROMPT, '0');
    assert.equal(params.NoDefaultCurrentDirectoryInExePath, '1');
    assert.notEqual(params.GIT_ALLOW_PROTOCOL, 'file:https');
  }
});
