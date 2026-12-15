import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { discoverCorpus, main, parseArgs, runReplay } from '../scripts/replay-corpus.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const script = path.join(repoRoot, 'scripts/replay-corpus.mjs');
// Other replay processes may run in parallel on this machine.
const tempVariable = process.platform === 'win32' ? 'TEMP' : 'TMPDIR';
const originalTemp = process.env[tempVariable];
let testTemp;
before(() => {
  testTemp = fs.mkdtempSync(path.join(os.tmpdir(), 'replay-test-'));
  process.env[tempVariable] = testTemp;
});
after(() => {
  if (originalTemp === undefined) delete process.env[tempVariable];
  else process.env[tempVariable] = originalTemp;
  fs.rmSync(testTemp, { recursive: true, force: true, maxRetries: 3 });
});

function write(file, contents) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, contents);
}

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'replay-corpus-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const base = path.join(root, 'base');
  const candidate = path.join(root, 'candidate');
  const corpus = path.join(root, 'corpus');
  write(path.join(base, 'archify/variant.txt'), 'original');
  write(path.join(base, 'archify/warning.txt'), 'warning/original');
  write(path.join(base, 'archify/bin/archify.mjs'), `
    import fs from 'node:fs';
    if (process.env.ARCHIFY_UPDATE_CHECK_DISABLED !== '1') process.exit(3);
    const [command, type, input, output] = process.argv.slice(2);
    if (command === 'finalize' && !process.argv.includes('--browser-check')) process.exit(3);
    const diagram = JSON.parse(fs.readFileSync(input, 'utf8'));
    const variant = fs.readFileSync(new URL('../variant.txt', import.meta.url), 'utf8');
    const reject = () => {
      if (command === 'finalize') {
        const receipt = { ok: false, status: 'fail', failedStage: 'deliver', diagnostics: [{ code: 'invalid/fixture' }], stages: {} };
        fs.writeFileSync(process.argv[process.argv.indexOf('--receipt') + 1], JSON.stringify(receipt));
        console.log(JSON.stringify(receipt));
      } else console.error(JSON.stringify({ ok: false, diagnostics: [{ code: 'invalid/fixture' }] }));
      process.exit(1);
    };
    if (!diagram.title) reject();
    const html = '<!doctype html><div class="diagram-container"><!-- ' + variant + ' --><svg data-routes="' + (variant === 'changed' ? 2 : 1) + '"><text>' + variant + '</text></svg></div>';
    if (command === 'render') {
      fs.writeFileSync(output, html);
      const warning = fs.readFileSync(new URL('../warning.txt', import.meta.url), 'utf8');
      console.error(JSON.stringify({ ok: true, diagnostics: [{ code: warning }] }));
    } else {
      fs.writeFileSync(output, html);
      const receipt = { ok: true, status: 'pass', diagnostics: [], stages: {
        check: { status: 'pass', receipt: { composition: { metrics: { properCrossings: 0, resolvedCrossovers: variant === 'changed' ? 2 : 1 } } } },
        'browser-check': { status: 'pass' },
      } };
      fs.writeFileSync(process.argv[process.argv.indexOf('--receipt') + 1], JSON.stringify(receipt));
      console.log(JSON.stringify({ ok: true, status: 'pass', gates: { check: 'pass', 'browser-check': 'pass' } }));
    }
  `);
  write(path.join(base, 'archify/scripts/check-render-output.mjs'), `
    import fs from 'node:fs';
    const html = fs.readFileSync(process.argv[2], 'utf8');
    const routes = Number(html.match(/data-routes="(\\d+)"/)[1]);
    console.log(JSON.stringify({ ok: true, checks: [{ name: 'finite_svg', ok: true }], composition: { metrics: { properCrossings: 0, resolvedCrossovers: routes } } }));
  `);
  write(path.join(corpus, 'a.architecture.json'), JSON.stringify({ diagram_type: 'architecture', title: 'A' }));
  write(path.join(corpus, 'b.workflow.json'), JSON.stringify({ diagram_type: 'workflow', title: 'B' }));
  write(path.join(corpus, 'invalid.architecture.json'), JSON.stringify({ diagram_type: 'architecture' }));
  write(path.join(corpus, 'package.json'), JSON.stringify({ name: 'not-a-diagram' }));
  write(path.join(corpus, 'diagram.receipt.json'), JSON.stringify({ ok: true }));
  fs.cpSync(base, candidate, { recursive: true });
  return { root, base, candidate, corpus };
}

function worktrees(root) {
  return execFileSync('git', ['worktree', 'list', '--porcelain'], { cwd: root, encoding: 'utf8' });
}

function temporaryEntries() {
  return fs.readdirSync(os.tmpdir()).filter(name => /^archify-replay-/.test(name)).sort();
}

function options(base, candidate, corpus, extra = {}) {
  return { base, candidate, corpus: Array.isArray(corpus) ? corpus : [corpus], types: null, limit: null, browserCheck: false,
    json: null, markdown: null, allowDiffs: false, help: false, ...extra };
}

test('identical directory and Git-ref replays preserve rejections, skips and cleanup', async t => {
  const { root, base, candidate, corpus } = fixture(t);
  const directory = await runReplay(options(base, candidate, corpus), { repoRoot: base });
  assert.equal(directory.exitCode, 0);
  assert.deepEqual(directory.report.summary, {
    discovered: 5, compared: 3, skipped: 2, identical: 2, identicalRejection: 1,
    changed: 0, error: 0, baseDurationMs: directory.report.summary.baseDurationMs,
    candidateDurationMs: directory.report.summary.candidateDurationMs,
    durationDeltaMs: directory.report.summary.durationDeltaMs,
  });
  assert.equal(directory.report.results[2].status, 'identical-rejection');
  assert.deepEqual(directory.report.results[2].base.diagnosticCodes, ['invalid/fixture']);
  assert.equal(directory.report.results[0].input, 'corpus-1/a.architecture.json');
  assert.equal(directory.report.skipped[0].path, 'corpus-1/diagram.receipt.json');
  assert.deepEqual(directory.report.skipped.map(entry => entry.reason), [
    'not-a-diagram: missing or unknown diagram_type', 'not-a-diagram: missing or unknown diagram_type',
  ]);
  assert.equal(fs.existsSync(path.join(candidate, 'archify/variant.txt')), true);

  const git = args => execFileSync('git', args, { cwd: base, encoding: 'utf8' });
  git(['init', '-q']); git(['config', 'user.name', 'Test']); git(['config', 'user.email', 'test@example.invalid']);
  git(['config', 'commit.gpgsign', 'false']); git(['add', '.']); git(['commit', '-qm', 'fixture']);
  const commit = git(['rev-parse', 'HEAD']).trim();
  git(['branch', 'test/with-slash', commit]);
  const unrelated = path.join(root, 'temporarily-unavailable');
  git(['worktree', 'add', '--quiet', '--detach', unrelated, commit]);
  fs.rmSync(unrelated, { recursive: true });
  const beforeWorktrees = worktrees(base);
  const beforeTemporary = temporaryEntries();
  const refs = await runReplay(options('test/with-slash', commit, corpus), { repoRoot: base });
  assert.equal(refs.exitCode, 0);
  assert.equal(refs.report.summary.identical, 2);
  assert.equal(refs.report.summary.identicalRejection, 1);
  assert.equal(worktrees(base), beforeWorktrees);
  assert.deepEqual(temporaryEntries(), beforeTemporary);
  assert.equal(fs.existsSync(root), true);
});

test('changed bytes and metrics fail closed, while allow-diffs and reports remain accurate', async t => {
  const { root, base, candidate, corpus } = fixture(t);
  write(path.join(candidate, 'archify/variant.txt'), 'changed');
  const json = path.join(root, 'reports/replay.json');
  const markdown = path.join(root, 'reports/replay.md');
  const result = await runReplay(options(base, candidate, corpus, { json, markdown }), { repoRoot: base });
  assert.equal(result.exitCode, 1);
  assert.equal(result.report.summary.changed, 2);
  const changed = result.report.results.find(entry => entry.input.endsWith('a.architecture.json'));
  assert.equal(changed.status, 'changed');
  assert.deepEqual(changed.changes, ['htmlSha256', 'svgSha256', 'metrics']);
  assert.notEqual(changed.base.htmlSha256, changed.candidate.htmlSha256);
  assert.notEqual(changed.base.svgSha256, changed.candidate.svgSha256);
  assert.equal(changed.base.metrics.resolvedCrossovers, 1);
  assert.equal(changed.candidate.metrics.resolvedCrossovers, 2);
  const report = JSON.parse(fs.readFileSync(json, 'utf8'));
  assert.equal(report.schemaVersion, 1);
  assert.deepEqual(report.summary, result.report.summary);
  assert.equal(report.results.length, 3);
  const text = fs.readFileSync(markdown, 'utf8');
  assert.match(text, /2 changed/);
  assert.match(text, /## Differences/);
  assert.match(text, /htmlSha256, svgSha256, metrics/);
  assert.match(text, /## Largest duration changes/);
  assert.match(text, /a\.architecture\.json/);
  assert.ok(!text.includes(corpus));
  const input = path.join(corpus, 'a.architecture.json');
  const original = fs.readFileSync(input);
  await assert.rejects(runReplay(options(base, candidate, input, { json: input })), /overwrite corpus input/);
  assert.deepEqual(fs.readFileSync(input), original);
  await assert.rejects(runReplay(options(base, candidate, input, { json, markdown: json })), /distinct paths/);
  assert.deepEqual(JSON.parse(fs.readFileSync(json, 'utf8')), report);

  const cli = spawnSync(process.execPath, [script, '--base', base, '--candidate', candidate,
    '--corpus', path.join(corpus, 'a.architecture.json'), '--allow-diffs'], { encoding: 'utf8' });
  assert.equal(cli.status, 0, cli.stderr);
  assert.match(cli.stdout, /1 changed/);
});

test('diagnostic-only warning changes are reported even when bytes and metrics match', async t => {
  const { root, base, candidate, corpus } = fixture(t);
  write(path.join(candidate, 'archify/warning.txt'), 'warning/changed');
  const result = await runReplay(options(base, candidate, path.join(corpus, 'a.architecture.json')), { repoRoot: base });
  assert.equal(result.exitCode, 1);
  assert.equal(result.report.summary.changed, 1);
  assert.deepEqual(result.report.results[0].changes, ['diagnosticCodes']);
  assert.deepEqual(result.report.results[0].base.diagnosticCodes, ['warning/original']);
  assert.deepEqual(result.report.results[0].candidate.diagnosticCodes, ['warning/changed']);
  assert.equal(result.report.results[0].base.htmlSha256, result.report.results[0].candidate.htmlSha256);
  assert.deepEqual(result.report.results[0].base.metrics, result.report.results[0].candidate.metrics);
  assert.equal(fs.existsSync(root), true);
});

test('allow-diffs never hides execution errors', async t => {
  const { base, candidate, corpus } = fixture(t);
  write(path.join(candidate, 'archify/bin/archify.mjs'), 'process.exit(0);\n');
  const result = await runReplay(options(base, candidate, path.join(corpus, 'a.architecture.json')), { repoRoot: base });
  assert.equal(result.exitCode, 1);
  assert.equal(result.report.summary.error, 1);
  assert.equal(result.report.results[0].status, 'error');
  const cli = spawnSync(process.execPath, [script, '--base', base, '--candidate', candidate,
    '--corpus', path.join(corpus, 'a.architecture.json'), '--allow-diffs'], { encoding: 'utf8' });
  assert.equal(cli.status, 1, cli.stderr);
  assert.match(cli.stdout, /1 errors/);
});

test('missing checker evidence and silent render failures are replay errors', async t => {
  const { base, candidate, corpus } = fixture(t);
  const input = path.join(corpus, 'a.architecture.json');
  write(path.join(candidate, 'archify/scripts/check-render-output.mjs'), 'process.exitCode = 0;\n');
  const missingCheck = await runReplay(options(base, candidate, input), { repoRoot: base });
  assert.equal(missingCheck.exitCode, 1);
  assert.match(missingCheck.report.results[0].candidate.error, /check-render-output.*valid JSON/);

  write(path.join(candidate, 'archify/bin/archify.mjs'), 'process.exitCode = 1;\n');
  const silentRender = await runReplay(options(candidate, candidate, input), { repoRoot: base });
  assert.equal(silentRender.exitCode, 1);
  assert.equal(silentRender.report.summary.error, 1);
  assert.equal(silentRender.report.summary.identicalRejection, 0);
});

test('finalize compares rejection stages and fails when browser verification is skipped', async t => {
  const { base, candidate, corpus } = fixture(t);
  const input = path.join(corpus, 'invalid.architecture.json');
  const runtime = path.join(candidate, 'archify/bin/archify.mjs');
  write(runtime, `
    console.log(JSON.stringify({ ok: false, status: 'fail', failedStage: 'validate', diagnostics: [{ code: 'invalid/fixture' }] }));
    process.exitCode = 1;
  `);
  const differentStage = await runReplay(options(base, candidate, input, { browserCheck: true }), { repoRoot: base });
  assert.equal(differentStage.exitCode, 1);
  assert.deepEqual(differentStage.report.results[0].changes, ['stage']);

  write(runtime, `
    console.log(JSON.stringify({ ok: false, status: 'skipped', failedStage: 'browser-check',
      diagnostics: [{ code: 'viewer/chrome-unavailable' }] }));
    process.exitCode = 2;
  `);
  const skipped = await runReplay(options(candidate, candidate, input, { browserCheck: true }), { repoRoot: base });
  assert.equal(skipped.exitCode, 1);
  assert.equal(skipped.report.summary.error, 1);
  assert.match(skipped.report.results[0].candidate.error, /viewer\/chrome-unavailable/);
  write(runtime, `
    console.log(JSON.stringify({ ok: false, status: 'fail', failedStage: 'browser-check',
      diagnostics: [{ code: 'viewer/browser-check-runtime' }] }));
    process.exitCode = 1;
  `);
  const brokenChrome = await runReplay(options(candidate, candidate, input, { browserCheck: true }), { repoRoot: base });
  assert.equal(brokenChrome.report.summary.error, 1);
});

test('type filters, limits, invalid arguments and unavailable sources fail closed', async t => {
  const { root, base, candidate, corpus } = fixture(t);
  const filtered = await runReplay(options(base, candidate, corpus, { types: ['workflow'] }), { repoRoot: base });
  assert.equal(filtered.report.summary.compared, 1);
  assert.equal(filtered.report.results[0].diagramType, 'workflow');
  assert.equal(filtered.report.skipped.length, 4);
  assert.ok(filtered.report.skipped.some(entry => entry.reason === 'type-filter: architecture'));
  const limited = discoverCorpus([corpus], { limit: 1 });
  assert.equal(limited.discovered, 5);
  assert.deepEqual(limited.inputs.map(input => input.type), ['architecture']);
  assert.throws(() => parseArgs(['--types', 'architecture,unknown']), /Unknown diagram type/);
  assert.throws(() => parseArgs(['--limit', '-1']), /non-negative integer/);
  assert.throws(() => parseArgs(['--base']), /missing value/);
  assert.throws(() => parseArgs(['--allow-diffs=false']), /does not take a value/);
  assert.throws(() => parseArgs(['--json', '--browser-check']), /Missing value/);
  await assert.rejects(runReplay(options(path.join(root, 'missing'), candidate, corpus), { repoRoot: base }), /Directory does not exist/);
  await assert.rejects(runReplay(options(base, 'not-a-ref', corpus), { repoRoot: base }), /Cannot resolve candidate Git ref/);
  await assert.rejects(runReplay(options('--evil', candidate, corpus), { repoRoot: base }), /Invalid base Git ref/);
  const notRuntime = path.join(root, 'not-runtime');
  fs.mkdirSync(notRuntime);
  await assert.rejects(runReplay(options(notRuntime, candidate, corpus), { repoRoot: base }), /does not contain archify\/bin\/archify\.mjs/);
  for (const args of [['--base', 'not-a-ref'], ['--types', 'unknown']]) {
    const cli = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });
    assert.equal(cli.status, 1);
    assert.match(cli.stderr, /replay-corpus:/);
  }
});

test('failed ref resolution, checkout and interrupted commands clean their own worktrees', async t => {
  const { base, candidate, corpus } = fixture(t);
  const git = args => execFileSync('git', args, { cwd: base, encoding: 'utf8' });
  git(['init', '-q']); git(['config', 'user.name', 'Test']); git(['config', 'user.email', 'test@example.invalid']);
  git(['config', 'commit.gpgsign', 'false']); git(['add', '.']); git(['commit', '-qm', 'fixture']);
  const beforeWorktrees = worktrees(base);
  const beforeTemporary = temporaryEntries();
  await assert.rejects(runReplay(options('HEAD', 'not-a-ref', corpus), { repoRoot: base }), /Cannot resolve candidate Git ref/);
  assert.equal(worktrees(base), beforeWorktrees);
  assert.deepEqual(temporaryEntries(), beforeTemporary);

  if (process.platform !== 'win32') {
    const lateWrite = path.join(candidate, 'stalled-command-finished');
    write(path.join(candidate, 'archify/bin/archify.mjs'), `
      import fs from 'node:fs';
      process.kill(process.ppid, process.env.REPLAY_TEST_SIGNAL);
      if (process.env.REPLAY_TEST_SIGNAL === 'SIGTERM') {
        setTimeout(() => fs.writeFileSync(process.env.REPLAY_TEST_MARKER, 'late'), 10000);
      }
    `);
    for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143]]) {
      const child = spawnSync(process.execPath, [script, '--base', candidate, '--candidate', 'HEAD', '--corpus', corpus], {
        encoding: 'utf8', timeout: 15000, env: { ...process.env, GIT_DIR: path.join(base, '.git'),
          REPLAY_TEST_SIGNAL: signal, REPLAY_TEST_MARKER: lateWrite },
      });
      assert.equal(child.status, code, child.stderr);
      assert.equal(fs.existsSync(lateWrite), false);
      assert.equal(worktrees(base), beforeWorktrees);
      assert.deepEqual(temporaryEntries(), beforeTemporary);
    }
  }

  const hooks = path.join(base, '.git', 'hooks');
  git(['config', 'core.hooksPath', hooks]);
  const hook = path.join(hooks, 'post-checkout');
  write(hook, '#!/bin/sh\nexit 1\n');
  fs.chmodSync(hook, 0o755);
  await assert.rejects(runReplay(options('HEAD', candidate, corpus), { repoRoot: base }), /git worktree failed/);
  assert.equal(worktrees(base), beforeWorktrees);
  assert.deepEqual(temporaryEntries(), beforeTemporary);
});

test('large renderer warnings and checker or finalize JSON survive pipe capture', async t => {
  const { base, candidate, corpus } = fixture(t);
  for (const [file, stream] of [['archify/bin/archify.mjs', "process.argv[2] === 'finalize' ? process.stdout : process.stderr"],
    ['archify/scripts/check-render-output.mjs', 'process.stdout']]) {
    const target = path.join(candidate, file);
    write(target, `(${stream}).write(' '.repeat(1024 * 1024 + 1));\n${fs.readFileSync(target, 'utf8')}`);
  }
  for (const browserCheck of [false, true]) {
    const replay = await runReplay(options(base, candidate, path.join(corpus, 'a.architecture.json'), { browserCheck }), { repoRoot: base });
    assert.equal(replay.report.summary.identical, 1);
  }
});

test('browser-check mode consumes finalize receipts and the CLI help exits zero', async t => {
  const { root, base, candidate, corpus } = fixture(t);
  const result = await runReplay(options(base, candidate, corpus, { browserCheck: true }), { repoRoot: base });
  assert.equal(result.exitCode, 0);
  assert.equal(result.report.summary.identical, 2);
  assert.equal(result.report.summary.identicalRejection, 1);
  assert.equal(result.report.results[0].base.metrics.resolvedCrossovers, 1);
  const alias = path.join(root, 'linked-scripts');
  fs.symlinkSync(path.dirname(script), alias, process.platform === 'win32' ? 'junction' : 'dir');
  const cli = spawnSync(process.execPath, [path.join(alias, path.basename(script)), '--help'], { encoding: 'utf8' });
  assert.equal(cli.status, 0, cli.stderr);
  assert.match(cli.stdout, /--browser-check/);
  assert.match(cli.stdout, /--allow-diffs/);
  assert.equal(await main(['--help']), 0);
});

test('real architecture and explainer artifacts replay byte-identically without a browser', async () => {
  const examples = path.join(repoRoot, 'archify/examples');
  const corpus = ['web-app.architecture.json', 'delivery.explainer.json'].map(file => path.join(examples, file));
  const beforeTemporary = temporaryEntries();
  const result = await runReplay(options(repoRoot, repoRoot, corpus), { repoRoot });
  assert.equal(result.exitCode, 0);
  assert.equal(result.report.summary.identical, 2);
  assert.equal(result.report.summary.error, 0);
  const architecture = result.report.results.find(entry => entry.diagramType === 'architecture').base;
  const explainer = result.report.results.find(entry => entry.diagramType === 'explainer').base;
  assert.equal(architecture.htmlSha256.length, 64);
  assert.match(architecture.svgSha256, /^[a-f0-9]{64}$/);
  assert.equal(typeof architecture.metrics.properCrossings, 'number');
  assert.match(explainer.htmlSha256, /^[a-f0-9]{64}$/);
  assert.equal(explainer.svgSha256, null);
  const discovered = discoverCorpus([], { repoRoot });
  assert.ok([...discovered.displayPaths.values()].every(label => !label.startsWith('corpus-')),
    'repository examples must use repo-relative display paths, not external corpus prefixes');
  assert.deepEqual(temporaryEntries(), beforeTemporary);
});

test('replay guards filtered corpus files, isolates finalize inputs, tracks rejected artifact diffs, tolerates plain stderr and forwards repo-root', async t => {
  const f = fixture(t);
  const excludedFile = path.join(f.corpus, 'a.architecture.json');
  const excludedOriginal = fs.readFileSync(excludedFile);
  await assert.rejects(
    () => runReplay({ ...options(f.base, f.candidate, f.corpus), types: ['workflow'], json: excludedFile }),
    /Report would overwrite corpus input/,
  );
  assert.deepEqual(fs.readFileSync(excludedFile), excludedOriginal);

  const evidenceRoot = path.join(f.root, 'evidence-checkout');
  fs.mkdirSync(evidenceRoot, { recursive: true });
  await assert.rejects(
    () => runReplay({ ...options(f.base, f.candidate, f.corpus), evidenceRepoRoot: path.join(f.root, 'missing-evidence') }),
    /--repo-root directory does not exist/,
  );

  // Plain-text render stderr + --repo-root forwarding + rejected artifact/metric diff detection.
  for (const [side, variant] of [[f.base, 'base-v1'], [f.candidate, 'cand-v2']]) {
    write(path.join(side, 'archify/bin/archify.mjs'), `
      import fs from 'node:fs';
      const [command, , input, output] = process.argv.slice(2);
      const rootFlag = process.argv.indexOf('--repo-root');
      if (rootFlag === -1 || process.argv[rootFlag + 1] !== ${JSON.stringify(fs.realpathSync(evidenceRoot))}) process.exit(4);
      if (command === 'finalize') {
        // Simulate finalize's in-place source-range auto-repair mutating its input path.
        fs.writeFileSync(input, JSON.stringify({ diagram_type: 'workflow', title: 'MUTATED' }));
        fs.writeFileSync(output, '<!doctype html><div class="diagram-container"><svg><text>ok</text></svg></div>');
        const receipt = { ok: true, status: 'pass', diagnostics: [], stages: { check: { status: 'pass', receipt: { composition: { metrics: { properCrossings: 0 } } } }, 'browser-check': { status: 'pass' } } };
        fs.writeFileSync(process.argv[process.argv.indexOf('--receipt') + 1], JSON.stringify(receipt));
        console.log(JSON.stringify({ ok: true, status: 'pass', gates: { check: 'pass', 'browser-check': 'pass' } }));
        process.exit(0);
      }
      fs.writeFileSync(output, '<!doctype html><div class="diagram-container"><svg><text>${variant}</text></svg></div>');
      console.error('plain-text informational warning');
    `);
    write(path.join(side, 'archify/scripts/check-render-output.mjs'), `
      console.log(JSON.stringify({ ok: false, checks: [{ name: 'legend_clearance', ok: false }], diagnostics: [{ code: 'check/legend_clearance' }], composition: { metrics: { properCrossings: ${variant === 'base-v1' ? 1 : 2} } } }));
      process.exit(1);
    `);
  }

  const rejectedDiff = await runReplay({
    ...options(f.base, f.candidate, f.corpus), types: ['workflow'], evidenceRepoRoot: evidenceRoot,
  });
  assert.equal(rejectedDiff.exitCode, 1);
  assert.equal(rejectedDiff.report.summary.changed, 1);
  assert.equal(rejectedDiff.report.summary.error, 0);
  assert.ok(rejectedDiff.report.results[0].changes.includes('htmlSha256'));
  assert.ok(rejectedDiff.report.results[0].changes.includes('metrics'));

  const workflowFile = path.join(f.corpus, 'b.workflow.json');
  const workflowOriginal = fs.readFileSync(workflowFile);
  const isolatedFinalize = await runReplay({
    ...options(f.base, f.candidate, f.corpus), types: ['workflow'], browserCheck: true, evidenceRepoRoot: evidenceRoot,
  });
  assert.equal(isolatedFinalize.exitCode, 0);
  assert.equal(isolatedFinalize.report.summary.identical, 1);
  assert.deepEqual(fs.readFileSync(workflowFile), workflowOriginal);
});

test('warm baselines follow package and input bytes, and allow-diffs still fails on lost delivery', async t => {
  const { root, base, candidate, corpus } = fixture(t);
  const input = path.join(corpus, 'a.architecture.json');
  const opts = options(base, candidate, input, { cacheDirectory: path.join(root, 'cache'), allowDiffs: true });
  const replay = () => runReplay(opts);
  assert.equal((await replay()).report.results[0].base.cached, undefined);
  write(path.join(candidate, 'archify/bin/archify.mjs'),
    'console.error(JSON.stringify({ok:false,diagnostics:[{code:"invalid/fixture"}]}));process.exit(1);');
  const loss = await replay();
  assert.equal(loss.report.results[0].base.cached, true);
  assert.equal(loss.exitCode, 1);
  assert.ok(loss.report.results[0].changes.includes('visual/delivery'));
  write(path.join(base, 'archify/warning.txt'), 'warning/new');
  assert.deepEqual((await replay()).report.results[0].base.diagnosticCodes, ['warning/new']);
  write(input, JSON.stringify({ diagram_type: 'architecture' }));
  assert.equal((await replay()).report.results[0].base.exitCode, 1);
});
