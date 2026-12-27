import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { computeTestFingerprint, selectTestsByDepGraph } from '../scripts/test-dep-graph.mjs';
import { pruneTestCache } from '../scripts/test-cache.mjs';

const first = 'test/first.test.mjs';
const second = 'test/second.test.mjs';
const helper = 'test/helpers/value.mjs';
const deep = 'src/deep.mjs';
const pass = "import test from 'node:test'; test('passed', () => {});";
const ciEnv = { CI: 'true', ARCHIFY_TEST_CACHE: '1', ARCHIFY_TEST_CACHE_CI: '1' };

function fixture(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'archify-cas-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const root = path.join(dir, 'repo');
  const cache = path.join(dir, 'cache');
  const write = (name, source) => {
    const target = path.join(root, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, source);
  };
  for (const script of ['run-tests', 'test-runner-options', 'test-dep-graph', 'test-cache']) {
    write(`scripts/${script}.mjs`, fs.readFileSync(new URL(`../scripts/${script}.mjs`, import.meta.url)));
  }
  write('archify/renderers/shared/path-semantics.mjs',
    fs.readFileSync(new URL('../archify/renderers/shared/path-semantics.mjs', import.meta.url)));
  write(first, `import test from 'node:test';
    import assert from 'node:assert/strict';
    import { value } from './helpers/value.mjs';
    test('from helper', () => assert.equal(value, 1));`);
  write(helper, "export { value } from '../../src/direct.mjs';");
  write('src/direct.mjs', "export const { value } = await import('./deep.mjs');");
  write(deep, 'export const value = 1;');
  write(second, pass);
  const env = { ...process.env, ARCHIFY_TEST_CACHE_DIR: cache };
  for (const name of ['NODE_TEST_CONTEXT', 'NODE_OPTIONS', 'NODE_V8_COVERAGE', 'CI', 'ARCHIFY_CHROME',
    'ARCHIFY_TEST_CACHE', 'ARCHIFY_TEST_CACHE_CI', 'ARCHIFY_TEST_CACHE_WRITE_ONLY']) delete env[name];
  const run = (args, extra = {}, runner = 'scripts/run-tests.mjs') => {
    const result = spawnSync(process.execPath, [runner, ...args], { cwd: root, encoding: 'utf8', env: { ...env, ...extra } });
    assert.ifError(result.error);
    return result;
  };
  return { root, cache, write, run };
}

test('the reverse closure covers static, re-exported, literal dynamic and cyclic dependencies', t => {
  const { root, write } = fixture(t);
  const third = 'test/third.test.mjs';
  write(third, "import './helpers/value.mjs';");
  write(deep, "import './direct.mjs'; export const value = 1;");
  const select = (...changes) => selectTestsByDepGraph(changes, [first, second, third], { root });
  assert.deepEqual(select(helper), { mode: 'selected', files: [first, third] });
  assert.deepEqual(select(deep, second).files, [first, second, third]);
  for (const file of ['package.json', 'pnpm-lock.yaml', 'unowned.txt', '../outside']) {
    assert.equal(select(helper, file).mode, 'full');
    assert.match(select(file).reason, /global|unknown/i);
  }
  const hash = options => computeTestFingerprint(first, { root, ...options });
  const before = hash();
  assert.equal(computeTestFingerprint(path.join(root, first)), before);
  assert.match(before, /^[a-f0-9]{64}$/);
  for (const field of ['nodeVersion', 'platform', 'arch', 'chromePath']) assert.notEqual(hash({ [field]: 'other' }), before);
  assert.equal(hash({ extraEnv: { A: 'a', B: 'b' } }), hash({ extraEnv: { B: 'b', A: 'a' } }));
  assert.notEqual(hash({ extraEnv: { A: 'changed' } }), before);
  write(second, 'throw new Error();');
  assert.equal(hash(), before);
  write('package.json', '{}');
  assert.notEqual(hash(), before);
  fs.unlinkSync(path.join(root, 'package.json'));
  write(deep, "import './direct.mjs'; export const value = 2;");
  assert.notEqual(hash(), before);
});

test('templates, schemas, examples and fixtures participate in keys and reverse selection', t => {
  const { root, write } = fixture(t);
  const assets = ['archify/assets/template.html', 'archify/schemas/a.json', 'archify/examples/a.json', 'test/fixtures/input.txt'];
  write(first, `import fs from 'node:fs';
    import path from 'node:path';
    fs.readFileSync(new URL('../archify/assets/template.html', import.meta.url));
    fs.readFileSync(path.join('archify', 'schemas', 'a.json'));
    fs.readFileSync('archify/examples/a.json');
    fs.readFileSync(new URL('./fixtures/input.txt', import.meta.url));`);
  for (const file of assets) write(file, 'before');
  for (const file of assets) {
    const before = computeTestFingerprint(first, { root });
    assert.ok(before);
    write(file, 'after');
    assert.notEqual(computeTestFingerprint(first, { root }), before);
    assert.deepEqual(selectTestsByDepGraph([file], [first, second], { root }).files, [first]);
  }
  write(first, 'await import(variable)');
  assert.deepEqual(selectTestsByDepGraph([helper], [first, second], { root }).files, [first]);
  for (const source of ['await import(variable)', "fs.readdirSync('archify')",
    "fs.readFileSync(process.argv[2])", "import '../archify/bin/archify.mjs'", "run('scripts/build-zip.sh')"]) {
    write(first, source);
    assert.equal(computeTestFingerprint(first, { root }), null, source);
  }
});

test('a local helper change runs its transitive consumers and preserves broader verification', t => {
  const { root, write, run } = fixture(t);
  for (const file of ['scripts/run-affected-tests.mjs', 'scripts/browser-test-inventory.mjs', 'scripts/ci-scope.mjs',
    'archify/renderers/shared/path-semantics.mjs']) write(file, fs.readFileSync(new URL('../' + file, import.meta.url)));
  write(second, "throw new Error('unrelated suite ran');");
  execFileSync('git', ['init', '-q'], { cwd: root });
  // Isolate the change without creating any commits.
  write('.git/info/exclude', '/*\n!/test/\n/test/*\n!/test/helpers/\n');
  const local = () => run(['--local'], {}, 'scripts/run-affected-tests.mjs');
  const result = local();
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /from helper/);
  assert.match(result.stderr, /Repository tests: 1 files/);

  // A helper shared by Code Analysis and ordinary Node + browser suites runs
  // every consumer without tripping CI's mixed-source guard.
  const browserReceipt = path.join(root, 'browser-receipt.json');
  write('scripts/run-browser-tests.mjs', `import fs from 'node:fs';
    fs.writeFileSync(${JSON.stringify(browserReceipt)}, JSON.stringify(process.argv.slice(2)));`);
  write('test/offline-font-browser.test.mjs', "import './helpers/value.mjs';");
  write('test/code-analysis-browser.test.mjs', "import './helpers/value.mjs';");
  const mixedHelper = local();
  assert.equal(mixedHelper.status, 0, mixedHelper.stderr);
  assert.match(mixedHelper.stdout, /from helper/);
  assert.deepEqual(JSON.parse(fs.readFileSync(browserReceipt, 'utf8')).sort(),
    ['test/code-analysis-browser.test.mjs', 'test/offline-font-browser.test.mjs']);
  fs.unlinkSync(path.join(root, 'test/offline-font-browser.test.mjs'));
  fs.unlinkSync(path.join(root, 'test/code-analysis-browser.test.mjs'));

  execFileSync('git', ['add', '-f', second], { cwd: root });
  assert.notEqual(local().status, 0, 'a directly changed failing test must still run');
  execFileSync('git', ['add', '-f', deep], { cwd: root });
  assert.match(local().stderr, /require broader verification/);
});

const [major, minor] = process.versions.node.split('.').map(Number);
const needsRunner = { skip: major === 18 && minor < 19 };

test('the runner reuses only unaffected files and actually runs a newly failing deep import', needsRunner, t => {
  const { root, cache, write, run } = fixture(t);
  function check(hits) {
    const result = run(['--cache']);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.ok(result.stderr.includes(`cached: ${hits} files skipped (hit rate ${50 * hits}%), ran: ${2 - hits} files`), result.stderr);
    if (hits === 2) assert.equal(result.stdout, '');
    if (hits === 1) assert.match(result.stdout, /from helper/);
  }
  check(0);
  const directory = path.join(cache, fs.readdirSync(cache)[0]);
  const entries = fs.readdirSync(directory);
  assert.equal(entries.length, 2);
  write('unrelated.txt', 'no consumers');
  check(2);
  for (const file of [first, helper, 'src/direct.mjs', deep]) {
    fs.appendFileSync(path.join(root, file), '\n// change');
    check(1);
  }
  write(deep, 'export const value = 2;');
  for (let i = 0; i < 2; i++) {
    const failure = run(['--cache']);
    assert.notEqual(failure.status, 0);
    assert.match(failure.stdout, /not ok.*from helper/);
  }
  const cached = entries.map(file => JSON.parse(fs.readFileSync(path.join(directory, file), 'utf8')));
  const entry = cached.find(result => result.file === path.normalize(second));
  assert.equal(entry.pass, 1);
  assert.equal(entry.skipped, 0);
  assert.ok(entry.timestamp > 0 && entry.durationMs >= 0);
  fs.writeFileSync(path.join(directory, entry.fingerprint + '.json'), '{broken');
  const recovery = run(['--cache', second]);
  assert.equal(recovery.status, 0);
  assert.match(recovery.stderr, /ran: 1 files/);
});

test('failure, skip and todo cannot publish successful entries', needsRunner, t => {
  const { cache, write, run } = fixture(t);
  write(first, pass + "test('fails', () => { throw Error('failure'); });");
  write(second, pass + "test.skip('missing');");
  write('test/third.test.mjs', pass + "test.todo('incomplete');");
  write('test/empty.test.mjs', 'export const nothing = true;');
  for (const extra of [{}, { ARCHIFY_TEST_CACHE_WRITE_ONLY: '1' }]) {
    const result = run(['--cache'], extra);
    assert.notEqual(result.status, 0);
    assert.match(result.stdout, /# SKIP/);
    assert.match(result.stdout, /# TODO/);
    assert.equal(fs.existsSync(cache), false);
  }
});

test('cache opt-in, incompatible invocations and clearing respect isolation', needsRunner, t => {
  const { root, cache, run } = fixture(t);
  const optIn = { ARCHIFY_TEST_CACHE: '1' };
  assert.match(run([second], optIn).stderr, /ran: 1 files/);
  assert.match(run(['--cache', second]).stderr, /hit rate 100%/);
  for (const [args, extra] of [[[second], {}], [['--no-cache', second], optIn],
    [[second], { CI: 'true', ARCHIFY_TEST_CACHE_WRITE_ONLY: '1', ARCHIFY_TEST_CACHE_CI: '1' }],
    [['--no-cache', second], { ...ciEnv, ARCHIFY_TEST_CACHE_WRITE_ONLY: '1' }],
    [['--test-name-pattern=passed', second], optIn], [['--shard=1/1'], optIn],
    [[second], { ...optIn, ARCHIFY_CHROME: 'chrome' }], [[second], { ...optIn, CI: 'true' }]]) {
    const result = run(args, extra);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /passed/);
    assert.doesNotMatch(result.stderr, /cached:/);
  }
  const sentinel = path.join(cache, 'keep');
  fs.writeFileSync(sentinel, 'unrelated');
  assert.equal(run(['--clear-cache']).status, 0);
  assert.ok(fs.existsSync(sentinel));
  assert.match(run([second], optIn).stderr, /ran: 1 files/);
  const inside = path.join(root, 'cache');
  assert.notEqual(run([second], { ...optIn, ARCHIFY_TEST_CACHE_DIR: inside }).status, 0);
  assert.equal(fs.existsSync(inside), false);
  if (process.platform !== 'win32') {
    const sharedDir = path.join(path.dirname(cache), 'world-writable-cache');
    fs.mkdirSync(sharedDir, { recursive: true });
    assert.match(run([second], { ...optIn, ARCHIFY_TEST_CACHE_DIR: sharedDir }).stderr, /ran: 1 files/);
    fs.chmodSync(sharedDir, 0o777);
    const untrusted = run([second], { ...optIn, ARCHIFY_TEST_CACHE_DIR: sharedDir });
    assert.notEqual(untrusted.status, 0, 'refusing to write into an untrusted cache directory');
    assert.match(untrusted.stderr, /untrusted|shared-writable/i);
  }
});

test('write-only CI runs execute warm files and seed verified entries for ordinary PRs', needsRunner, t => {
  const { write, run } = fixture(t);
  const seed = { ...ciEnv, ARCHIFY_TEST_CACHE_WRITE_ONLY: '1' };
  write(second, `import test from 'node:test';
    import assert from 'node:assert/strict';
    test('child isolation', () => {
      assert.equal(process.env.ARCHIFY_TEST_CACHE, undefined);
      assert.equal(process.env.ARCHIFY_TEST_CACHE_CI, undefined);
      assert.equal(process.env.ARCHIFY_TEST_CACHE_DIR, undefined);
      assert.equal(process.env.ARCHIFY_TEST_CACHE_WRITE_ONLY, undefined);
    });`);
  for (const args of [[second], ['--shard=1/1']]) {
    const count = args[0] === second ? 1 : 2;
    const cold = run(args, seed);
    assert.equal(cold.status, 0, cold.stderr + cold.stdout);
    assert.ok(cold.stderr.includes(`cached: 0 files skipped (hit rate 0%), ran: ${count} files`));
    assert.match(cold.stdout, /child isolation/);
    const warm = run(args, ciEnv);
    assert.equal(warm.status, 0, warm.stderr);
    assert.match(warm.stderr, /hit rate 100%\), ran: 0 files/);
    assert.equal(warm.stdout, '');
  }
  const repeat = run(['--shard=1/1'], seed);
  assert.equal(repeat.status, 0, repeat.stderr);
  assert.match(repeat.stderr, /cached: 0 files skipped \(hit rate 0%\), ran: 2 files/);
  assert.match(repeat.stdout, /from helper/);
  assert.match(repeat.stdout, /child isolation/);
});

test('CI opt-in enables CAS caching for unsharded and sharded runs with dependency invalidation', needsRunner, t => {
  const { root, write, run } = fixture(t);

  // CI=true with ARCHIFY_TEST_CACHE_CI=1 alone (without ARCHIFY_TEST_CACHE=1 or --cache) stays cold.
  const withoutOptIn = run([second], { CI: 'true', ARCHIFY_TEST_CACHE_CI: '1' });
  assert.equal(withoutOptIn.status, 0, withoutOptIn.stderr);
  assert.doesNotMatch(withoutOptIn.stderr, /cached:/);

  // --no-cache still wins over CI env opt-in.
  const noCache = run(['--no-cache', second], ciEnv);
  assert.equal(noCache.status, 0, noCache.stderr);
  assert.doesNotMatch(noCache.stderr, /cached:/);

  // Unsharded CI opt-in populates and hits cache, while stripping CI cache env from child tests.
  const probeTest = 'test/probe-child.test.mjs';
  write(probeTest, `import test from 'node:test';
    import assert from 'node:assert/strict';
    test('nested runner does not inherit ARCHIFY_TEST_CACHE_CI', () => {
      assert.equal(process.env.ARCHIFY_TEST_CACHE, undefined);
      assert.equal(process.env.ARCHIFY_TEST_CACHE_CI, undefined);
    });`);
  const coldSingle = run([probeTest], ciEnv);
  assert.equal(coldSingle.status, 0, coldSingle.stderr);
  assert.match(coldSingle.stderr, /cached: 0 files skipped \(hit rate 0%\), ran: 1 files/);
  const warmSingle = run([probeTest], ciEnv);
  assert.equal(warmSingle.status, 0, warmSingle.stderr);
  assert.match(warmSingle.stderr, /cached: 1 files skipped \(hit rate 100%\), ran: 0 files/);
  fs.unlinkSync(path.join(root, probeTest));

  // Sharded CI opt-in slices files first and caches per shard file with transitive invalidation.
  const shard1List = run(['--shard=1/2', '--list'], ciEnv);
  const shard2List = run(['--shard=2/2', '--list'], ciEnv);
  assert.equal(shard1List.status, 0, shard1List.stderr);
  assert.equal(shard2List.status, 0, shard2List.stderr);
  assert.equal(shard1List.stderr, '');
  assert.equal(shard2List.stderr, '');
  const shard1Files = shard1List.stdout.trim().split('\n');
  const shard2Files = shard2List.stdout.trim().split('\n');
  assert.equal(shard1Files.length, 1);
  assert.equal(shard2Files.length, 1);

  for (const shardArg of ['--shard=1/2', '--shard=2/2']) {
    const cold = run([shardArg], ciEnv);
    assert.equal(cold.status, 0, cold.stderr);
    assert.match(cold.stderr, /cached: 0 files skipped \(hit rate 0%\), ran: 1 files/);
  }
  for (const shardArg of ['--shard=1/2', '--shard=2/2']) {
    const warm = run([shardArg], ciEnv);
    assert.equal(warm.status, 0, warm.stderr);
    assert.match(warm.stderr, /cached: 1 files skipped \(hit rate 100%\), ran: 0 files/);
  }

  // Changing deep dependency invalidates only the shard containing first.test.mjs.
  fs.appendFileSync(path.join(root, deep), '\n// invalidate transitive shard');
  const firstShardArg = shard1Files[0].endsWith('first.test.mjs') ? '--shard=1/2' : '--shard=2/2';
  const secondShardArg = firstShardArg === '--shard=1/2' ? '--shard=2/2' : '--shard=1/2';
  const affectedShard = run([firstShardArg], ciEnv);
  assert.equal(affectedShard.status, 0, affectedShard.stderr);
  assert.match(affectedShard.stderr, /cached: 0 files skipped \(hit rate 0%\), ran: 1 files/);
  const unaffectedShard = run([secondShardArg], ciEnv);
  assert.equal(unaffectedShard.status, 0, unaffectedShard.stderr);
  assert.match(unaffectedShard.stderr, /cached: 1 files skipped \(hit rate 100%\), ran: 0 files/);
});

test('cache pruning evicts expired entries and bounds total entry count while preserving active hits', needsRunner, t => {
  const { root, cache, run } = fixture(t);
  const optIn = { ARCHIFY_TEST_CACHE: '1' };
  const initial = run([second], optIn);
  assert.equal(initial.status, 0, initial.stderr);
  const namespaceDir = path.join(cache, fs.readdirSync(cache)[0]);
  const [activeFile] = fs.readdirSync(namespaceDir);
  assert.ok(activeFile);

  // Backdate the active entry to 20 days ago; a warm run refreshes it via hit() so it survives pruning.
  const twentyDaysAgo = new Date(Date.now() - 20 * 24 * 60 * 60 * 1000);
  fs.utimesSync(path.join(namespaceDir, activeFile), twentyDaysAgo, twentyDaysAgo);

  // Add an unhit stale entry from 20 days ago; runWithTestCache should prune it automatically.
  const expiredName = 'a'.repeat(64) + '.json';
  fs.writeFileSync(path.join(namespaceDir, expiredName), JSON.stringify({ stale: true }), { mode: 0o600 });
  fs.utimesSync(path.join(namespaceDir, expiredName), twentyDaysAgo, twentyDaysAgo);

  const warm = run([second], optIn);
  assert.equal(warm.status, 0, warm.stderr);
  assert.match(warm.stderr, /hit rate 100%/);
  assert.equal(fs.existsSync(path.join(namespaceDir, activeFile)), true, 'active hit must survive pruning');
  assert.equal(fs.existsSync(path.join(namespaceDir, expiredName)), false, 'expired unhit entry must be pruned');

  // Verify maxEntries cap retains only the newest entries.
  const now = Date.now();
  const extraEntries = ['b', 'c', 'd', 'e'].map((ch, idx) => {
    const name = ch.repeat(64) + '.json';
    const filePath = path.join(namespaceDir, name);
    fs.writeFileSync(filePath, '{}', { mode: 0o600 });
    const ts = new Date(now - (idx + 1) * 10_000);
    fs.utimesSync(filePath, ts, ts);
    return name;
  });
  const previousEnv = process.env.ARCHIFY_TEST_CACHE_DIR;
  process.env.ARCHIFY_TEST_CACHE_DIR = cache;
  try {
    const removed = pruneTestCache(root, { maxEntries: 3, now });
    assert.equal(removed, 2);
  } finally {
    if (previousEnv === undefined) delete process.env.ARCHIFY_TEST_CACHE_DIR;
    else process.env.ARCHIFY_TEST_CACHE_DIR = previousEnv;
  }
  const remaining = fs.readdirSync(namespaceDir);
  assert.equal(remaining.length, 3);
  assert.ok(remaining.includes(activeFile));
  assert.ok(remaining.includes(extraEntries[0]));
  assert.ok(remaining.includes(extraEntries[1]));
  assert.ok(!remaining.includes(extraEntries[2]));
  assert.ok(!remaining.includes(extraEntries[3]));
});

test('cli helper consumers fingerprint archify/ and test/fixtures/, hit on unrelated edits, and fail closed on unsafe ops', needsRunner, t => {
  const { root, write, run } = fixture(t);
  write('test/helpers/renderer.mjs', fs.readFileSync(new URL('./helpers/renderer.mjs', import.meta.url)));
  write('test/helpers/cli.mjs', fs.readFileSync(new URL('./helpers/cli.mjs', import.meta.url)));
  write('archify/renderers/shared/artifact-stages.mjs', `
    export const checkerPath = '';
    export const canInlineStage = () => false;
    export const runInlineStage = async () => ({ status: 0, stdout: '', stderr: '' });
  `);
  write('archify/bin/cli/dispatch.mjs', `
    export const prepareCli = async () => ({ kind: 'unsupported' });
    export const runCli = async () => ({ status: 0, stdout: '', stderr: '' });
  `);
  write('archify/unrelated-module.mjs', 'export const version = 1;\n');
  write('test/fixtures/sample.json', '{"ok":true}\n');
  write('README.md', '# Initial\n');

  const cliConsumer = 'test/cli-consumer.test.mjs';
  write(cliConsumer, `import test from 'node:test';
    import assert from 'node:assert/strict';
    import fs from 'node:fs';
    import path from 'node:path';
    import { tmp } from './helpers/cli.mjs';
    import { canInlineStage } from '../archify/renderers/shared/artifact-stages.mjs';
    test('cli helper deterministic consumer', () => {
      const output = path.join(tmp, 'diagram.html');
      fs.writeFileSync(output, 'ok');
      assert.equal(fs.readFileSync(output, 'utf8'), 'ok');
      assert.equal(canInlineStage(), false);
    });`);

  const initialFp = computeTestFingerprint(cliConsumer, { root });
  assert.match(initialFp, /^[a-f0-9]{64}$/);

  const cold = run(['--cache', cliConsumer]);
  assert.equal(cold.status, 0, cold.stderr + cold.stdout);
  assert.match(cold.stderr, /cached: 0 files skipped \(hit rate 0%\), ran: 1 files/);

  // Editing an unrelated file (README.md or another test file) keeps fingerprint unchanged and hits cache.
  write('README.md', '# Updated docs\n');
  write(second, "import test from 'node:test'; test('changed unrelated', () => {});");
  assert.equal(computeTestFingerprint(cliConsumer, { root }), initialFp);
  const warmAfterUnrelated = run(['--cache', cliConsumer]);
  assert.equal(warmAfterUnrelated.status, 0, warmAfterUnrelated.stderr + warmAfterUnrelated.stdout);
  assert.match(warmAfterUnrelated.stderr, /cached: 1 files skipped \(hit rate 100%\), ran: 0 files/);

  // Editing any file under archify/ immediately invalidates the fingerprint and reruns the test.
  write('archify/unrelated-module.mjs', 'export const version = 2;\n');
  const invalidatedFp = computeTestFingerprint(cliConsumer, { root });
  assert.notEqual(invalidatedFp, initialFp);
  assert.match(invalidatedFp, /^[a-f0-9]{64}$/);
  const afterArchifyChange = run(['--cache', cliConsumer]);
  assert.equal(afterArchifyChange.status, 0, afterArchifyChange.stderr + afterArchifyChange.stdout);
  assert.match(afterArchifyChange.stderr, /cached: 0 files skipped \(hit rate 0%\), ran: 1 files/);

  // Reading process.env.ARCHIFY_CHROME without launching Chrome stays cacheable
  // and incorporates chromePath into the fingerprint (run-tests.mjs bypasses
  // cache whenever ARCHIFY_CHROME is set).
  write('test/chrome-env-check.test.mjs', `import './helpers/cli.mjs';\nconst chrome = process.env.ARCHIFY_CHROME;\n`);
  const chromeFp = computeTestFingerprint('test/chrome-env-check.test.mjs', { root });
  assert.match(chromeFp, /^[a-f0-9]{64}$/);
  assert.notEqual(computeTestFingerprint('test/chrome-env-check.test.mjs', { root, chromePath: '/custom/chrome' }), chromeFp);

  // High-risk boundary patterns must remain uncacheable (fingerprint === null) even when importing cli.mjs.
  for (const unsafeSnippet of [
    'find' + 'Chrome();',
    'new Chrome' + 'VisualBrowser();',
    "import { spawnSync } from 'node:child_process'; spawnSync('git', ['status']);",
    "const secret = process.env.CUSTOM_SECRET;",
    "const z = 'scripts/build-zip.sh';",
    "import fs from 'node:fs'; fs.readdirSync('archify');",
    "await import(dynamicPath);",
    "import '../archify/bin/archify.mjs';",
    "import fs from 'node:fs'; fs.readFileSync(process.argv[2]);",
  ]) {
    write('test/unsafe-cli-consumer.test.mjs', `import './helpers/cli.mjs';\n${unsafeSnippet}\n`);
    assert.equal(computeTestFingerprint('test/unsafe-cli-consumer.test.mjs', { root }), null, unsafeSnippet);
  }
});

test('vendored cjs bundles hash opaquely without diagnostic-string false blockers', t => {
  const { root, write } = fixture(t);
  write('archify/modules/code-analysis/vendor/typescript.cjs',
    "module.exports = 'dynamic import(notReallyDynamic) and require(alsoFake)';\n");
  write('test/vendor-consumer.test.mjs',
    "import '../archify/modules/code-analysis/vendor/typescript.cjs';\n");
  const initialFp = computeTestFingerprint('test/vendor-consumer.test.mjs', { root });
  assert.match(initialFp, /^[a-f0-9]{64}$/);
  write('archify/modules/code-analysis/vendor/typescript.cjs',
    "module.exports = 'updated bundle bytes';\n");
  const updatedFp = computeTestFingerprint('test/vendor-consumer.test.mjs', { root });
  assert.match(updatedFp, /^[a-f0-9]{64}$/);
  assert.notEqual(updatedFp, initialFp);
  assert.deepEqual(
    selectTestsByDepGraph(['archify/modules/code-analysis/vendor/typescript.cjs'],
      ['test/vendor-consumer.test.mjs', second], { root }).files,
    ['test/vendor-consumer.test.mjs'],
  );
});

test('static renderer tests narrow archify invalidation while general cli helpers stay fail-closed', t => {
  const { root, write } = fixture(t);
  write('test/helpers/renderer.mjs', fs.readFileSync(new URL('./helpers/renderer.mjs', import.meta.url)));
  write('test/helpers/cli.mjs', fs.readFileSync(new URL('./helpers/cli.mjs', import.meta.url)));
  write('archify/renderers/shared/artifact-stages.mjs',
    "export const checkerPath = ''; export const canInlineStage = () => false; export const runInlineStage = async () => ({ status: 0, stdout: '', stderr: '' });\n");
  write('archify/bin/cli/dispatch.mjs',
    "import { spawnSync } from 'node:child_process'; export const prepareCli = async () => ({ kind: 'unsupported' }); export const runCli = async () => ({ status: 0, stdout: '', stderr: '' });\n");
  write('archify/scripts/check-render-output.mjs', 'export const ok = true;\n');
  write('archify/renderers/shared/geometry.mjs', 'export const g = 1;\n');
  write('archify/renderers/architecture/helper.mjs', 'export const h = 1;\n');
  write('archify/renderers/architecture/render-architecture.mjs',
    "import './helper.mjs'; import '../shared/geometry.mjs'; export const renderFile = () => {};\n");
  write('archify/renderers/workflow/render-workflow.mjs',
    "import '../shared/geometry.mjs'; export const renderFile = () => {};\n");
  write('archify/SKILL.md', '# v1\n');

  const archTest = 'test/arch-static-renderer.test.mjs';
  write(archTest, `import { fileURLToPath } from 'node:url';
    import { runRendererInProcess } from './helpers/renderer.mjs';
    const renderer = fileURLToPath(new URL('../archify/renderers/architecture/render-architecture.mjs', import.meta.url));
    await runRendererInProcess([renderer, 'input.json', '--layout-json']);\n`);
  const renderFixtureTest = 'test/arch-render-fixture.test.mjs';
  write(renderFixtureTest, `import { renderFixture } from './helpers/renderer.mjs';
    await renderFixture('architecture', 'input.json', 'out.html');\n`);
  const generalTest = 'test/general-cli-fast.test.mjs';
  write(generalTest, `import { runFast } from './helpers/cli.mjs';
    await runFast(['help']);\n`);

  const inventory = [archTest, renderFixtureTest, generalTest, second];
  const archFp = computeTestFingerprint(archTest, { root });
  const fixtureFp = computeTestFingerprint(renderFixtureTest, { root });
  const generalFp = computeTestFingerprint(generalTest, { root });
  assert.match(archFp, /^[a-f0-9]{64}$/);
  assert.match(fixtureFp, /^[a-f0-9]{64}$/);
  assert.match(generalFp, /^[a-f0-9]{64}$/);

  // Negative checks: SKILL.md, unrelated workflow renderer, and CLI dispatch must NOT bust renderer.mjs tests.
  for (const unrelated of [
    'archify/SKILL.md',
    'archify/renderers/workflow/render-workflow.mjs',
    'archify/bin/cli/dispatch.mjs',
  ]) {
    const sel = selectTestsByDepGraph([unrelated], inventory, { root });
    assert.deepEqual(sel.files, [generalTest], `${unrelated} should only invalidate general CLI consumer`);
  }
  write('archify/SKILL.md', '# v2\n');
  write('archify/renderers/workflow/render-workflow.mjs',
    "import '../shared/geometry.mjs'; export const renderFile = () => 2;\n");
  assert.equal(computeTestFingerprint(archTest, { root }), archFp);
  assert.equal(computeTestFingerprint(renderFixtureTest, { root }), fixtureFp);
  assert.notEqual(computeTestFingerprint(generalTest, { root }), generalFp);

  // Positive checks: dispatch.mjs invalidates cli.mjs consumers; artifact-stages.mjs invalidates both.
  const generalAfterDispatch = computeTestFingerprint(generalTest, { root });
  write('archify/bin/cli/dispatch.mjs',
    "export const prepareCli = async () => ({ kind: 'unsupported' }); export const runCli = async () => ({ status: 1, stdout: '', stderr: '' });\n");
  assert.notEqual(computeTestFingerprint(generalTest, { root }), generalAfterDispatch);
  assert.equal(computeTestFingerprint(archTest, { root }), archFp);
  assert.equal(computeTestFingerprint(renderFixtureTest, { root }), fixtureFp);

  const archBeforeStage = computeTestFingerprint(archTest, { root });
  const fixtureBeforeStage = computeTestFingerprint(renderFixtureTest, { root });
  const generalBeforeStage = computeTestFingerprint(generalTest, { root });
  assert.deepEqual(
    selectTestsByDepGraph(['archify/renderers/shared/artifact-stages.mjs'], inventory, { root }).files,
    [archTest, renderFixtureTest, generalTest],
  );
  write('archify/renderers/shared/artifact-stages.mjs',
    "export const checkerPath = ''; export const canInlineStage = () => true; export const runInlineStage = async () => ({ status: 0, stdout: '', stderr: '' });\n");
  assert.notEqual(computeTestFingerprint(archTest, { root }), archBeforeStage);
  assert.notEqual(computeTestFingerprint(renderFixtureTest, { root }), fixtureBeforeStage);
  assert.notEqual(computeTestFingerprint(generalTest, { root }), generalBeforeStage);

  // Positive checks: architecture module and shared geometry MUST bust both static renderer tests.
  for (const dep of ['archify/renderers/architecture/helper.mjs', 'archify/renderers/shared/geometry.mjs']) {
    const sel = selectTestsByDepGraph([dep], inventory, { root });
    assert.deepEqual(sel.files, [archTest, renderFixtureTest, generalTest], `${dep} must invalidate static renderer tests`);
  }
  const archBeforeHelper = computeTestFingerprint(archTest, { root });
  const fixtureBeforeHelper = computeTestFingerprint(renderFixtureTest, { root });
  write('archify/renderers/architecture/helper.mjs', 'export const h = 2;\n');
  assert.notEqual(computeTestFingerprint(archTest, { root }), archBeforeHelper);
  assert.notEqual(computeTestFingerprint(renderFixtureTest, { root }), fixtureBeforeHelper);
});

test('site fixture consumers follow the gallery builder, templates and canonical examples', () => {
  const gallery = 'test/gallery.test.mjs';
  const xml = 'test/generated-artifact-xml.test.mjs';
  const slides = 'test/story-pptx.test.mjs';
  const suites = [gallery, xml, slides];
  for (const file of ['archify/assets/template.html', 'archify/examples/agent-run.lifecycle.json',
    'website/src/data/gallery-presentation.mjs']) {
    assert.deepEqual(selectTestsByDepGraph([file], suites), { mode: 'selected', files: suites }, file);
  }
  assert.deepEqual(selectTestsByDepGraph(['scripts/case-evidence.mjs'], suites),
    { mode: 'selected', files: [gallery, xml] });
  assert.deepEqual(selectTestsByDepGraph(['scripts/build-gallery.mjs'], suites),
    { mode: 'selected', files: [gallery, xml] });
});
