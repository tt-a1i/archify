import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { run, runFast, tmp } from './helpers/cli.mjs';
import { prepareCli } from '../archify/bin/cli/dispatch.mjs';

const cases = [
  ['--help'],
  ['guide', '展示 Kafka topic 消费者组和死信队列'],
  ['not-a-command', '--help'],
  ['inspect', 'architecture'],
  ['validate', '--json'],
  ['validate', 'workflow', 'input.json', '--quality', '--json'],
  ['compare', 'architecture', '--json'],
];

function assertSameResult(actual, expected) {
  assert.equal(actual.status, expected.status);
  assert.equal(actual.signal, expected.signal);
  assert.equal(actual.stdout, expected.stdout);
  assert.equal(actual.stderr, expected.stderr);
  assert.equal(actual.error, expected.error);
  assert.deepEqual(actual.output, expected.output);
}

test('cli runner: fast diagnostics match real process bytes', async () => {
  for (const args of cases) {
    assertSameResult(await runFast(args), run(args));
  }
});

test('cli runner: consecutive calls retain independent output and status', async () => {
  for (const args of [...cases, ...cases.slice().reverse()]) {
    assertSameResult(await runFast(args), run(args));
  }
  assert.equal(process.exitCode, undefined);
});

test('cli runner: concurrent calls isolate argv, output, and status', async () => {
  const expected = cases.map(args => run(args));
  const actual = await Promise.all(cases.map(args => runFast(args)));
  for (let index = 0; index < actual.length; index += 1) {
    assertSameResult(actual[index], expected[index]);
  }
});

test('cli runner: leaves parent environment and cwd unchanged', async () => {
  const previous = process.env.ARCHIFY_LAYOUT_REPORT_PATH;
  process.env.ARCHIFY_LAYOUT_REPORT_PATH = path.join(tmp, 'inherited-layout.json');
  const env = { ...process.env };
  const cwd = process.cwd();
  try {
    assertSameResult(await runFast(['--help'], { cwd: tmp }), run(['--help'], { cwd: tmp }));
    assert.deepEqual({ ...process.env }, env);
    assert.equal(process.cwd(), cwd);
    assert.equal(fs.existsSync(process.env.ARCHIFY_LAYOUT_REPORT_PATH), false);
  } finally {
    if (previous === undefined) delete process.env.ARCHIFY_LAYOUT_REPORT_PATH;
    else process.env.ARCHIFY_LAYOUT_REPORT_PATH = previous;
  }
});

test('cli runner: spawn override and unsupported options use the real entry point', async () => {
  const marker = path.join(tmp, 'runner-spawn-marker');
  const preload = path.join(tmp, 'runner-spawn-preload.mjs');
  fs.writeFileSync(preload, `import fs from 'node:fs'; fs.writeFileSync(${JSON.stringify(marker)}, 'spawned');\n`);
  const previous = process.env.ARCHIFY_TEST_CLI_RUNNER;
  const previousNodeOptions = process.env.NODE_OPTIONS;
  const nodeOptions = `--import=${pathToFileURL(preload).href}`;
  process.env.ARCHIFY_TEST_CLI_RUNNER = 'spawn';
  process.env.NODE_OPTIONS = nodeOptions;
  try {
    const expected = run(['--help']);
    fs.rmSync(marker);
    const spawned = await runFast(['--help']);
    assert.equal(fs.readFileSync(marker, 'utf8'), 'spawned');
    assertSameResult(spawned, expected);

    fs.rmSync(marker);
    process.env.ARCHIFY_TEST_CLI_RUNNER = 'auto';
    const fast = await runFast(['--help']);
    assert.equal(fs.existsSync(marker), false);
    assertSameResult(fast, expected);

    const fallback = await runFast(['--help'], { env: { ...process.env, NODE_OPTIONS: nodeOptions } });
    assert.equal(fs.readFileSync(marker, 'utf8'), 'spawned');
    assertSameResult(fallback, expected);
    assert.deepEqual((await prepareCli(['validate', 'workflow', 'input.json'])).kind, 'operation');
  } finally {
    if (previous === undefined) delete process.env.ARCHIFY_TEST_CLI_RUNNER;
    else process.env.ARCHIFY_TEST_CLI_RUNNER = previous;
    if (previousNodeOptions === undefined) delete process.env.NODE_OPTIONS;
    else process.env.NODE_OPTIONS = previousNodeOptions;
  }
});

test('cli runner: unexpected exceptions propagate unchanged', async () => {
  const failure = new Error('unexpected runner failure');
  await assert.rejects(runFast(['--help'], {
    get env() { throw failure; },
  }), error => error === failure);
});
