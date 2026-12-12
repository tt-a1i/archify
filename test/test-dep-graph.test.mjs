import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { computeTestFingerprint, selectTestsByDepGraph } from '../scripts/test-dep-graph.mjs';

const first = 'test/first.test.mjs';
const second = 'test/second.test.mjs';
const helper = 'test/helpers/value.mjs';
const deep = 'src/deep.mjs';
const pass = "import test from 'node:test'; test('passed', () => {});";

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
  for (const name of ['NODE_TEST_CONTEXT', 'NODE_OPTIONS', 'NODE_V8_COVERAGE', 'CI', 'ARCHIFY_CHROME', 'ARCHIFY_TEST_CACHE']) delete env[name];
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
  const result = run(['--cache']);
  assert.notEqual(result.status, 0);
  assert.match(result.stdout, /# SKIP/);
  assert.match(result.stdout, /# TODO/);
  assert.equal(fs.existsSync(cache), false);
});

test('cache opt-in, incompatible invocations and clearing respect isolation', needsRunner, t => {
  const { root, cache, run } = fixture(t);
  const optIn = { ARCHIFY_TEST_CACHE: '1' };
  assert.match(run([second], optIn).stderr, /ran: 1 files/);
  assert.match(run(['--cache', second]).stderr, /hit rate 100%/);
  for (const [args, extra] of [[[second], {}], [['--no-cache', second], optIn],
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
    assert.equal(untrusted.status, 0, untrusted.stderr);
    assert.match(untrusted.stderr, /ran: 1 files/, 'group/world-writable cache directory must not suppress test execution');
  }
});
