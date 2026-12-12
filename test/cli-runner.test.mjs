import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { run, runFast, skillRoot, tmp } from './helpers/cli.mjs';
import { prepareCli } from '../archify/bin/cli/dispatch.mjs';
import { TYPES, rendererPath } from '../archify/bin/cli/runtime.mjs';
import { canInlineStage, checkerPath, isBundledStage, runInlineStage } from '../archify/renderers/shared/artifact-stages.mjs';
import { translateMessage } from '../archify/renderers/shared/i18n.mjs';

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

test('cli runner: only bundled stage entry points qualify for in-process execution', () => {
  for (const script of [checkerPath, ...Array.from(TYPES, rendererPath)]) {
    assert.ok(isBundledStage(script), `Review changes to ${script} and refresh its SHA-256 in artifact-stages.mjs`);
  }
  const copy = path.join(tmp, 'check-render-output.mjs');
  fs.copyFileSync(checkerPath, copy);
  assert.equal(isBundledStage(copy), false);
  for (const env of [{ NODE_OPTIONS: '--trace-warnings' }, { ARCHIFY_CLI_SUBPROCESS: '1' }, { ARCHIFY_CHECK_MAX_BUFFER: '1024' }]) {
    assert.equal(canInlineStage(checkerPath, env), false);
  }
});

test('cli runner: concurrent renderers isolate quality, locale, layout output and process state', async () => {
  const cwd = process.cwd();
  const env = { ...process.env };
  const argv = [...process.argv];
  const listeners = process.listeners('uncaughtException');
  const key = 'viewer.common.close';
  const original = translateMessage('en', key);
  const fixture = path.join(skillRoot, 'examples/agent-tool-call.workflow.json');
  await Promise.all(['standard', 'showcase'].map(async quality => {
    const spec = JSON.parse(fs.readFileSync(fixture, 'utf8'));
    const label = `Close-${quality}`;
    Object.assign(spec.meta, { locale: 'en', translations: { [key]: label } });
    fs.writeFileSync(path.join(tmp, `${quality}.json`), JSON.stringify(spec));
    const output = path.join(tmp, `${quality}.html`);
    const layout = path.join(tmp, `${quality}.layout.json`);
    const result = await runInlineStage([rendererPath('workflow'), `${quality}.json`, `${quality}.html`], {
      cwd: tmp, env: { ...env, ARCHIFY_QUALITY_PROFILE: quality, ARCHIFY_LAYOUT_REPORT_PATH: layout },
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, `${output}\n`);
    const html = fs.readFileSync(output, 'utf8');
    assert.ok(html.includes(label));
    assert.ok(html.includes(`data-quality-profile="${quality}"`));
    assert.equal(JSON.parse(fs.readFileSync(layout, 'utf8')).diagram_type, 'workflow');
  }));
  assert.equal(translateMessage('en', key), original);
  assert.deepEqual(process.listeners('uncaughtException'), listeners);
  assert.deepEqual(process.argv, argv);
  assert.deepEqual({ ...process.env }, env);
  assert.equal(process.cwd(), cwd);
});
