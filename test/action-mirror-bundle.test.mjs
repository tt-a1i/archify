import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { assertCamoSafeSvg } from '../archify/renderers/shared/svg-bake.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const packager = path.join(repoRoot, 'scripts', 'build-action-mirror.mjs');
const fixture = side => fs.readFileSync(path.join(repoRoot, 'archify', 'examples', `checkout-platform.${side}.architecture.json`));
const baseEnv = {
  PATH: process.env.PATH,
  SystemRoot: process.env.SystemRoot,
  TEMP: process.env.TEMP,
  TMP: process.env.TMP,
  TMPDIR: process.env.TMPDIR,
};

function makeTempDir(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return fs.realpathSync(dir);
}

function buildMirror(outDir) {
  const result = spawnSync(process.execPath, [packager, '--out', outDir], {
    cwd: repoRoot,
    encoding: 'utf8',
    timeout: 60_000,
    env: baseEnv,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  return JSON.parse(result.stdout.trim());
}

function listFilesWithHashes(root) {
  const entries = [];
  const walk = dir => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(abs);
      } else {
        const rel = path.relative(root, abs).split(path.sep).join('/');
        const hash = createHash('sha256').update(fs.readFileSync(abs)).digest('hex');
        entries.push([rel, hash]);
      }
    }
  };
  walk(root);
  return entries;
}

function initGitWorkspace(t) {
  const root = makeTempDir(t, 'archify-mirror-ws-');
  const write = (rel, data) => {
    const abs = path.join(root, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, data);
  };
  const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');
  const git = (...args) => execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    stdio: 'pipe',
    env: {
      ...baseEnv,
      GIT_CONFIG_GLOBAL: os.devNull,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_AUTHOR_NAME: 'Fixture',
      GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
      GIT_COMMITTER_NAME: 'Fixture',
      GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
      GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z',
      GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z',
    },
  }).trim();
  git('init', '--quiet', '-b', 'base');
  const commit = name => {
    if (name !== 'base') git('switch', '-q', '-c', name);
    git('add', '--', '.');
    git('commit', '-qm', name);
    return git('rev-parse', `refs/heads/${name}`);
  };
  return { root, write, read, git, commit };
}

function runMirrorAction(mirrorDir, workspaceDir, env = {}, args = [], expectedStatus = 0) {
  const outputs = path.join(workspaceDir, 'outputs');
  const summary = path.join(workspaceDir, 'summary');
  fs.writeFileSync(outputs, '');
  fs.writeFileSync(summary, '');
  const runner = path.join(mirrorDir, 'integrations', 'github-action', 'run.mjs');
  const result = spawnSync(process.execPath, [runner, ...args], {
    cwd: workspaceDir,
    encoding: 'utf8',
    timeout: 60_000,
    env: {
      ...baseEnv,
      GITHUB_WORKSPACE: workspaceDir,
      GITHUB_OUTPUT: outputs,
      GITHUB_STEP_SUMMARY: summary,
      ...env,
    },
  });
  assert.ifError(result.error);
  assert.equal(result.status, expectedStatus, `${result.stdout}\n${result.stderr}`);
  const values = {};
  const lines = fs.readFileSync(outputs, 'utf8').trimEnd().split(/\r?\n/);
  for (let i = 0; i < lines.length && lines[i]; i += 1) {
    if (lines[i].includes('<<')) {
      const [name, delimiter] = lines[i].split('<<');
      const end = lines.indexOf(delimiter, i + 1);
      values[name] = lines.slice(i + 1, end).join('\n');
      i = end;
    } else {
      const idx = lines[i].indexOf('=');
      values[lines[i].slice(0, idx)] = lines[i].slice(idx + 1);
    }
  }
  const receipt = values['receipt-json'] ? JSON.parse(fs.readFileSync(path.join(workspaceDir, values['receipt-json']), 'utf8')) : null;
  return { ...result, values, receipt, markdown: fs.readFileSync(summary, 'utf8').trimEnd() };
}

test('action mirror is deterministic, minimal, and has valid Marketplace root metadata', t => {
  const mirrorA = makeTempDir(t, 'archify-mirror-a-');
  const mirrorB = makeTempDir(t, 'archify-mirror-b-');

  const summaryA = buildMirror(mirrorA);
  const summaryB = buildMirror(mirrorB);

  assert.equal(summaryA.fileCount, summaryB.fileCount);
  assert.equal(summaryA.totalBytes, summaryB.totalBytes);
  assert.deepEqual(listFilesWithHashes(mirrorA), listFilesWithHashes(mirrorB));

  // Verify no bloat directories or lockfiles slipped in.
  const files = listFilesWithHashes(mirrorA).map(([rel]) => rel);
  for (const forbidden of [/^website\//, /^docs\//, /^examples\//, /^archify\/examples\//, /^test\//, /\/test\//, /^viewer\//, /^\.github\//, /pnpm-lock\.yaml$/, /node_modules\//, /\.ts$/]) {
    assert.ok(!files.some(file => forbidden.test(file)), `Unexpected bundled file matching ${forbidden}`);
  }

  // Verify root action.yml Marketplace fields and entrypoint existence.
  const actionYml = parse(fs.readFileSync(path.join(mirrorA, 'action.yml'), 'utf8'));
  assert.equal(actionYml.name, 'archify-action');
  assert.equal(actionYml.author, 'tt-a1i');
  assert.ok(actionYml.description && actionYml.description.length <= 125);
  assert.match(actionYml.description, /tt-a1i\/archify/);
  assert.match(actionYml.description, /archify\.si/);
  assert.match(actionYml.description, /code-analysis/);
  assert.match(actionYml.description, /fail-on-drift/);
  assert.equal(actionYml.branding?.icon, 'git-pull-request');
  assert.equal(actionYml.branding?.color, 'blue');
  assert.equal(actionYml.runs?.using, 'composite');

  const runCmd = actionYml.runs.steps[0].run;
  const match = runCmd.match(/\$GITHUB_ACTION_PATH\/([^\s"]+)/);
  assert.ok(match, `Expected $GITHUB_ACTION_PATH entrypoint in: ${runCmd}`);
  const mainEntry = path.join(mirrorA, ...match[1].split('/'));
  assert.ok(fs.existsSync(mainEntry) && fs.statSync(mainEntry).isFile(), `Missing entrypoint: ${match[1]}`);

  // Zero source patching on action runtime files.
  for (const rel of ['run.mjs', 'lib/engines.mjs', 'lib/github.mjs', 'lib/inputs.mjs', 'lib/report.mjs', 'lib/snapshots.mjs']) {
    const srcBytes = fs.readFileSync(path.join(repoRoot, 'integrations', 'github-action', rel));
    const mirroredBytes = fs.readFileSync(path.join(mirrorA, 'integrations', 'github-action', rel));
    assert.ok(srcBytes.equals(mirroredBytes), `Unexpected modification in ${rel}`);
  }

  // Required Marketplace README & license compliance files.
  const readme = fs.readFileSync(path.join(mirrorA, 'README.md'), 'utf8');
  assert.ok(readme.includes('https://archify.si/pr-diff-ci-drift'));
  assert.ok(readme.includes('https://github.com/tt-a1i/archify'));
  for (const legal of ['LICENSE', 'LICENSE-MIT', 'NOTICE', 'THIRD_PARTY_NOTICES.md', 'archify/assets/JetBrainsMono-OFL.txt', 'archify/modules/code-analysis/vendor/LICENSES.txt']) {
    assert.ok(fs.existsSync(path.join(mirrorA, ...legal.split('/'))), `Missing ${legal}`);
  }
  assert.ok(fs.readFileSync(path.join(mirrorA, 'LICENSE')).equals(fs.readFileSync(path.join(repoRoot, 'LICENSE'))));

  // Refuses to overwrite a non-empty directory.
  const failResult = spawnSync(process.execPath, [packager, '--out', mirrorA], { encoding: 'utf8', env: baseEnv });
  assert.notEqual(failResult.status, 0);
  assert.match(failResult.stderr, /must be empty/);
});

test('isolated mirror executes CLI help, compare, TS code-analysis, and Python code-analysis with zero repo references', t => {
  const mirrorDir = makeTempDir(t, 'archify-mirror-run-');
  buildMirror(mirrorDir);

  // 1. CLI --help from isolated mirror.
  const help = spawnSync(process.execPath, [path.join(mirrorDir, 'archify', 'bin', 'archify.mjs'), '--help'], {
    cwd: mirrorDir,
    encoding: 'utf8',
    timeout: 30_000,
    env: baseEnv,
  });
  assert.ifError(help.error);
  assert.equal(help.status, 0, `${help.stdout}\n${help.stderr}`);
  assert.match(help.stdout, /compare/);

  // 2. Compare mode (produces delta HTML + light/dark SVGs + receipt + comment.md).
  const compareWs = makeTempDir(t, 'archify-mirror-cmp-');
  fs.writeFileSync(path.join(compareWs, 'base.json'), fixture('base'));
  fs.writeFileSync(path.join(compareWs, 'head.json'), fixture('head'));
  const cmp = runMirrorAction(mirrorDir, compareWs, {}, [
    '--mode', 'compare',
    '--base-diagram', 'base.json',
    '--head-diagram', 'head.json',
    '--dry-run',
  ]);
  const expectedVersion = JSON.parse(fs.readFileSync(path.join(repoRoot, 'archify', 'package.json'), 'utf8')).version;
  assert.equal(cmp.receipt.archifyVersion, expectedVersion);
  assert.equal(cmp.values['has-changes'], 'true');
  assert.equal(cmp.values['drift-status'], 'drift');
  assert.ok(fs.readFileSync(path.join(compareWs, cmp.values['artifact-html']), 'utf8').includes('data-view="delta"'));
  for (const theme of ['light', 'dark']) {
    const svg = fs.readFileSync(path.join(compareWs, cmp.values[`svg-${theme}`]), 'utf8');
    assert.ok(assertCamoSafeSvg(svg).ok);
    assert.ok(svg.includes(`data-theme="${theme}"`));
  }

  // 3. TypeScript code-analysis mode (detects real cycle regression using bundled typescript.cjs).
  const tsRepo = initGitWorkspace(t);
  tsRepo.write('src/a.ts', 'import { b } from "./b";\nexport const a = b;\n');
  tsRepo.write('src/b.ts', 'export const b = 1;\n');
  const tsBase = tsRepo.commit('base');
  tsRepo.write('src/b.ts', 'import { a } from "./a";\nexport const b = a;\n');
  const tsHead = tsRepo.commit('feature');
  const tsResult = runMirrorAction(mirrorDir, tsRepo.root, {}, [
    '--mode', 'code-analysis',
    '--analysis-path', 'src',
    '--language', 'ts',
    '--base-ref', tsBase,
    '--head-ref', tsHead,
    '--fail-on-drift', 'true',
    '--dry-run',
  ], 1);
  assert.equal(tsResult.values['drift-status'], 'drift');
  assert.ok(tsResult.receipt.analysis.regressions.some(item => item.code === 'coupling/import-cycle'));

  // 4. Python code-analysis mode (verifies bundled py extractor).
  const pyRepo = initGitWorkspace(t);
  pyRepo.write('src/app.py', 'def greet():\n    return "hi"\n');
  const pyBase = pyRepo.commit('base');
  pyRepo.write('src/app.py', 'def greet():\n    return "hello"\n');
  const pyHead = pyRepo.commit('feature');
  const pyResult = runMirrorAction(mirrorDir, pyRepo.root, {}, [
    '--mode', 'code-analysis',
    '--analysis-path', 'src',
    '--language', 'py',
    '--base-ref', pyBase,
    '--head-ref', pyHead,
    '--fail-on-drift', 'true',
    '--dry-run',
  ]);
  assert.equal(pyResult.values['drift-status'], 'clean');
  assert.equal(pyResult.receipt.analysis.changedSources, 1);
});

test('packager ignores untracked files and rejects symlinks escaping the source root', t => {
  const cloneDir = makeTempDir(t, 'archify-mirror-src-');
  const outsideFile = path.join(makeTempDir(t, 'archify-mirror-ext-'), 'secret.json');
  fs.writeFileSync(outsideFile, '{"secret":true}\n');

  execFileSync('git', ['clone', '--shared', '--no-checkout', repoRoot, cloneDir], {
    stdio: 'pipe',
    env: baseEnv,
  });
  execFileSync('git', ['-C', cloneDir, 'checkout', '--quiet', 'HEAD'], {
    stdio: 'pipe',
    env: baseEnv,
  });

  const cleanMirror = makeTempDir(t, 'archify-mirror-clean-');
  const buildFromClone = outDir => {
    const result = spawnSync(process.execPath, [packager, '--root', cloneDir, '--out', outDir], {
      cwd: repoRoot,
      encoding: 'utf8',
      timeout: 60_000,
      env: baseEnv,
    });
    return result;
  };
  const cleanResult = buildFromClone(cleanMirror);
  assert.ifError(cleanResult.error);
  assert.equal(cleanResult.status, 0, `${cleanResult.stdout}\n${cleanResult.stderr}`);

  // Untracked locale JSON must not enter the bundle.
  const untrackedLocale = path.join(cloneDir, 'archify', 'locales', 'local-review.json');
  fs.writeFileSync(untrackedLocale, '{"untracked":true}\n');
  const dirtyMirror = makeTempDir(t, 'archify-mirror-dirty-');
  const dirtyResult = buildFromClone(dirtyMirror);
  assert.ifError(dirtyResult.error);
  assert.equal(dirtyResult.status, 0, `${dirtyResult.stdout}\n${dirtyResult.stderr}`);
  assert.equal(fs.existsSync(path.join(dirtyMirror, 'archify', 'locales', 'local-review.json')), false);
  assert.deepEqual(listFilesWithHashes(dirtyMirror), listFilesWithHashes(cleanMirror));

  // Symlink inside a swept directory must fail closed.
  const symlinkPath = path.join(cloneDir, 'archify', 'locales', 'escape.json');
  fs.symlinkSync(outsideFile, symlinkPath);
  const symMirror = makeTempDir(t, 'archify-mirror-sym-');
  const symResult = buildFromClone(symMirror);
  assert.notEqual(symResult.status, 0);
  assert.match(symResult.stderr, /symlink/i);
});
