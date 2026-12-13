import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { run, runFast, runRendererInProcess, sha256, skillRoot, tmp } from './helpers/cli.mjs';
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

    const fallback = await runFast(['--help'], { env: { ...process.env, NODE_OPTIONS: nodeOptions }, maxBuffer: 1024 * 1024 });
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

test('cli runner: relative render, check and validation match the public CLI in independent directories', async () => {
  const fixture = path.join(skillRoot, 'examples/agent-tool-call.workflow.json');
  const original = { cwd: process.cwd(), env: { ...process.env }, exitCode: process.exitCode };
  await Promise.all(['standard', 'showcase'].map(async quality => {
    const cwd = fs.mkdtempSync(path.join(tmp, 'relative-'));
    const env = { ...process.env, ARCHIFY_QUALITY_PROFILE: quality, ARCHIFY_LAYOUT_REPORT_PATH: path.join(cwd, 'unexpected.json') };
    fs.copyFileSync(fixture, path.join(cwd, 'input.json'));
    for (const args of [
      ['render', 'workflow', 'input.json', 'output.html'],
      ['check', 'output.html', '--json'],
      ['validate', 'workflow', 'input.json', '--layout-json'],
      ['validate', 'workflow', 'missing.json', '--json'],
    ]) {
      const actual = await runFast(args, { cwd, env });
      if (args[0] === 'render') {
        assert.equal(actual.status, 0, actual.stderr);
        assert.ok(fs.readFileSync(path.join(cwd, 'output.html'), 'utf8').includes(`data-quality-profile="${quality}"`));
      }
      assertSameResult(actual, run(args, { cwd, env }));
    }
    assert.equal(fs.existsSync(env.ARCHIFY_LAYOUT_REPORT_PATH), false);
  }));
  assert.deepEqual({ cwd: process.cwd(), env: { ...process.env }, exitCode: process.exitCode }, original);
});

test('cli runner: delivery and compare publish relative artifacts and receipts in the invocation directory', async () => {
  const cwd = fs.mkdtempSync(path.join(tmp, 'publish-'));
  const examples = path.join(skillRoot, 'examples');
  const delivered = await runFast(['deliver', 'workflow', path.join(examples, 'agent-tool-call.workflow.json'),
    'delivered.html', '--json'], { cwd, env: { ...process.env, ARCHIFY_UPDATE_CHECK_DISABLED: '1' } });
  assert.equal(delivered.status, 0, delivered.stderr || delivered.stdout);
  const receipt = JSON.parse(delivered.stdout);
  assert.equal(receipt.update.reason, 'disabled');
  assert.equal(receipt.artifact.sha256, sha256(path.join(cwd, 'delivered.html')));
  const compared = await runFast(['compare', 'architecture', path.join(examples, 'checkout-platform.base.architecture.json'),
    path.join(examples, 'checkout-platform.head.architecture.json'), 'delta.html', '--receipt', 'receipt.json', '--json'], { cwd });
  assert.equal(compared.status, 0, compared.stderr || compared.stdout);
  assert.deepEqual(JSON.parse(compared.stdout), JSON.parse(fs.readFileSync(path.join(cwd, 'receipt.json'), 'utf8')));
  assert.ok(fs.statSync(path.join(cwd, 'delta.html')).size > 0);
});

test('cli runner: a replacement renderer and explicit buffer limits retain process semantics', async () => {
  const script = path.join(tmp, 'render-replacement.mjs');
  fs.writeFileSync(script, 'console.log(process.pid); process.exitCode = 7;');
  const result = await runRendererInProcess([script]);
  assert.equal(result.status, 7);
  assert.notEqual(Number(result.stdout), process.pid);
  const limited = run(['--help'], { maxBuffer: 16 });
  assert.equal(limited.error.code, 'ENOBUFS');
});

test('cli runner: explicit capacity counts UTF-8 bytes on each output stream', async () => {
  for (const [args, stream] of [
    [['guide', '展示 Kafka 消费者组'], 'stdout'],
    [['validate', '未知类型', 'input.json'], 'stderr'],
  ]) {
    const expected = run(args);
    const maxBuffer = Buffer.byteLength(expected[stream]);
    assert.ok(maxBuffer > expected[stream].length);
    assertSameResult(await runFast(args, { maxBuffer }), expected);
    const limited = await runFast(args, { maxBuffer: maxBuffer - 1 });
    if (process.env.ARCHIFY_TEST_CLI_RUNNER === 'spawn') {
      assert.equal(limited.error.code, 'ENOBUFS');
    } else {
      assert.equal(limited.error.code, 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER');
      assert.match(limited.error.message, new RegExp(stream));
      assert.equal(limited.status, null);
      assert.equal(limited[stream], expected[stream].slice(0, -1));
      const prefix = expected[stream].split(/[^\x00-\x7f]/u, 1)[0];
      const partial = await runFast(args, { maxBuffer: prefix.length + 1 });
      assert.equal(partial[stream], prefix);
      assert.equal(partial.output[stream === 'stdout' ? 1 : 2], prefix);
    }
  }
});

test('cli runner: story and PR diagnostics and relative paths are local to the invocation', async () => {
  for (const args of [
    ['story', 'scan', '不存在.html', '--json'],
    ['pr', 'validate', 'missing.json', '--json'],
    ['pr', 'build', 'missing.json', '--out-dir', 'out', '--json'],
  ]) {
    assertSameResult(await runFast(args, { cwd: tmp }), run(args, { cwd: tmp }));
  }
  assert.equal(process.exitCode, undefined);
});
