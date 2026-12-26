import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { isBuiltin } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse } from 'yaml';
import ts from '../archify/modules/code-analysis/vendor/typescript.cjs';
import { architecture } from '../archify/renderers/shared/generated-validators.mjs';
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
        const bytes = fs.readFileSync(abs);
        entries.push([rel, createHash('sha256').update(bytes).digest('hex'), bytes.length]);
      }
    }
  };
  walk(root);
  return entries;
}

function assertRuntimeBytes(entries) {
  // Keep the exceptions independent of the builder. Every other file,
  // including lazy imports and vendored assets, must match its source.
  const metadata = new Set(['action.yml', 'README.md', 'archify/package.json', 'archify/modules/code-analysis/package.json']);
  const variants = new Map([
    ['archify/bin/archify.mjs', 'archify.mjs'],
    ['archify/modules/code-analysis/extract/index.mjs', 'adapters.mjs'],
    ['archify/modules/code-analysis/lib/external.mjs', 'external.mjs'],
    ['archify/modules/code-analysis/overlay/atlas-view.mjs', 'atlas-view.mjs'],
    ['archify/renderers/shared/check-html.mjs', 'check-html.mjs'],
    ['archify/renderers/shared/generated-validators.mjs', 'generated-validators.mjs'],
  ]);
  for (const [rel, digest] of entries) {
    if (metadata.has(rel)) continue;
    const source = variants.has(rel) ? path.join('integrations/github-action/mirror', variants.get(rel)) : rel;
    const bytes = fs.readFileSync(path.join(repoRoot, source));
    assert.equal(digest, createHash('sha256').update(bytes).digest('hex'), rel);
    variants.delete(rel);
  }
  assert.deepEqual([...variants.keys()], [], 'missing Action modules');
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

test('action mirror is deterministic, minimal, and has valid Marketplace root metadata', async t => {
  const mirrorA = makeTempDir(t, 'archify-mirror-a-');
  const mirrorB = makeTempDir(t, 'archify-mirror-b-');

  const summaryA = buildMirror(mirrorA);
  const summaryB = buildMirror(mirrorB);

  assert.equal(summaryA.fileCount, summaryB.fileCount);
  assert.equal(summaryA.totalBytes, summaryB.totalBytes);
  const entries = listFilesWithHashes(mirrorA);
  assert.deepEqual(entries, listFilesWithHashes(mirrorB));
  assertRuntimeBytes(entries);
  assert.equal(summaryA.fileCount, entries.length);
  assert.equal(summaryA.totalBytes, entries.reduce((sum, [, , size]) => sum + size, 0));

  const files = entries.map(([rel]) => rel);
  // Only the standalone audit ships from the PR package.
  const audit = 'archify/pr/checks-touched.mjs';
  assert.ok(files.includes(audit));
  const otherFiles = files.filter(file => file !== audit);
  for (const forbidden of [
    /(^|\/)(?:website|docs|examples|references|test|viewer|\.github|node_modules)\//,
    /pnpm-lock\.yaml$/, /\.ts$/,
    /^archify\/(?:mcp|explainer|story|pr)\//,
    /^archify\/bin\/cli\/(?:dispatch|artifact-commands|delivery-capabilities|explainer-input)\.mjs$/,
    /^archify\/bin\/(?:open-artifact|update-notice)\.mjs$/,
    /^archify\/renderers\/shared\/excalidraw-/,
    /^archify\/renderers\/(?!architecture\/|shared\/)/,
    /^archify\/modules\/code-analysis\/(?:import\/|bin\/serve\.mjs$|overlay\/vendor\/)/,
    /\/atlas3d\.[^/]+$/,
    /^archify\/modules\/code-analysis\/extract\/(?:go|rust|c|cpp)\//,
  ]) {
    assert.deepEqual(otherFiles.filter(file => forbidden.test(file)), [], `Unexpected bundled files matching ${forbidden}`);
  }
  // Leave room for routine changes to the four parsers and architecture renderer.
  assert.ok(summaryA.fileCount <= 270, `Action mirror grew to ${summaryA.fileCount} files`);
  assert.ok(summaryA.totalBytes <= 18_000_000, `Action mirror grew to ${summaryA.totalBytes} bytes`);

  // Check literal import(), require() and re-exports too, even on paths the
  // fixtures don't take. No ancestor node_modules or source checkout fallback.
  const inventory = new Set(files);
  for (const file of files.filter(name => name.endsWith('.mjs'))) {
    const source = fs.readFileSync(path.join(mirrorA, file), 'utf8');
    for (const { fileName } of ts.preProcessFile(source, true, true).importedFiles) {
      if (isBuiltin(fileName)) continue;
      assert.match(fileName, /^\.{1,2}\//, `External dependency in ${file}: ${fileName}`);
      assert.ok(inventory.has(path.posix.join(path.posix.dirname(file), fileName)), `Missing ${fileName} from ${file}`);
    }
  }
  // Shared PR Artifacts publisher lives under archify/shared/ while archify/pr/ stays fully excluded above.
  assert.ok(files.includes('archify/shared/github-artifacts.mjs'), 'Expected archify/shared/github-artifacts.mjs in action mirror');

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

  // Both stages require the reviewed checker entrypoint before importing it.
  const stages = await import(pathToFileURL(path.join(mirrorA, 'archify/renderers/shared/artifact-stages.mjs')));
  const renderer = path.join(mirrorA, 'archify/renderers/architecture/render-architecture.mjs');
  for (const stage of [stages.checkerPath, renderer]) {
    assert.ok(stages.canInlineStage(stage, {}), stage);
  }

  // Required Marketplace README & license compliance files.
  const readme = fs.readFileSync(path.join(mirrorA, 'README.md'), 'utf8');
  assert.ok(readme.includes('https://archify.si/pr-diff-ci-drift'));
  assert.ok(readme.includes('https://github.com/tt-a1i/archify'));
  assert.ok(readme.includes('publish-pr-artifacts'));
  for (const legal of [
    'LICENSE', 'LICENSE-MIT', 'NOTICE', 'THIRD_PARTY_NOTICES.md', 'archify/assets/JetBrainsMono-OFL.txt',
    'archify/shared/vendor/README.md', 'archify/shared/vendor/parse5-LICENSE.txt', 'archify/shared/vendor/entities-LICENSE.txt',
    'archify/modules/code-analysis/vendor/LICENSES.txt', 'archify/modules/code-analysis/extract/py/upstream/LICENSE.txt',
  ]) {
    assert.ok(fs.existsSync(path.join(mirrorA, ...legal.split('/'))), `Missing ${legal}`);
  }
  assert.ok(fs.readFileSync(path.join(mirrorA, 'LICENSE')).equals(fs.readFileSync(path.join(repoRoot, 'LICENSE'))));

  // Refuses to overwrite a non-empty directory.
  const failResult = spawnSync(process.execPath, [packager, '--out', mirrorA], { encoding: 'utf8', env: baseEnv });
  assert.notEqual(failResult.status, 0);
  assert.match(failResult.stderr, /must be empty/);
});

test('the mirror preserves Architecture validation and rejects unavailable capabilities', async t => {
  const mirror = makeTempDir(t, 'archify-mirror-runtime-');
  buildMirror(mirror);
  const load = rel => import(pathToFileURL(path.join(mirror, 'archify', rel)));
  const validators = await load('renderers/shared/generated-validators.mjs');
  assert.deepEqual(Object.keys(validators), ['architecture']);
  const validate = validators.architecture;
  assert.equal(validate.length, architecture.length);
  assert.deepEqual(validate.evaluated, architecture.evaluated);
  const valid = JSON.parse(fixture('head'));
  const nested = structuredClone(valid);
  delete nested.components[0].id;
  const nonPortable = structuredClone(valid);
  nonPortable.meta.output = 'é'.repeat(128) + '.html';
  const context = { instancePath: '/payload' };
  for (const [document, keyword] of [[valid, null], [nested, 'required'], [nonPortable, 'portablePath'], [valid, null]]) {
    assert.equal(validate(document, context), architecture(document, context));
    assert.deepEqual(validate.errors, architecture.errors);
    if (keyword) assert.ok(validate.errors.some(error => error.keyword === keyword));
    else assert.equal(validate.errors, null, 'successful validation clears previous diagnostics');
  }

  const { checkRenderOutputHtml } = await load('scripts/check-render-output.mjs');
  assert.throws(() => checkRenderOutputHtml('<html data-archify-artifact="explainer">'), /Explainer HTML is unsupported/);
  const workspace = makeTempDir(t, 'archify-mirror-capabilities-');
  const cli = (...args) => spawnSync(process.execPath, [path.join(mirror, 'archify/bin/archify.mjs'), ...args], {
    cwd: workspace, encoding: 'utf8', timeout: 30_000, env: baseEnv,
  });
  for (const args of [['deliver', 'explainer'], ['export-excalidraw', 'architecture'], ['code-analysis', 'serve']]) {
    const result = cli(...args);
    assert.equal(result.status, 2, result.stderr);
    assert.match(result.stderr, /archify-action:/);
  }
  const open = cli('deliver', 'architecture', 'input.json', 'out.html', '--open', '--json');
  assert.equal(open.status, 2, open.stderr);
  assert.equal(JSON.parse(open.stdout).diagnostics[0].subject.option, '--open');
  assert.deepEqual(fs.readdirSync(workspace), []);

  fs.writeFileSync(path.join(workspace, 'index.ts'), 'export const id = 1;\n');
  const { extractFacts, buildGraph, evaluateGraph } = await load('modules/code-analysis/lib/analysis.mjs');
  const { facts, config } = extractFacts(workspace, { language: 'ts' });
  const graph = buildGraph(facts, config);
  assert.throws(() => evaluateGraph(graph, { ...config, external: {} }, facts, { root: workspace }),
    error => error.diagnostics?.[0]?.code === 'external/unsupported');
  const { buildOverlay } = await load('modules/code-analysis/overlay/inject.mjs');
  const { html } = buildOverlay({ ir: valid, graph, facts, html: '<div class="toolbar"></div><svg data-node-id="a"></svg>' });
  assert.ok(html.includes('id="bauify-atlas-script"'));
  assert.ok(!html.includes('id="bauify-three"') && !html.includes('id="bauify-atlas3d-script"'));
});

test('isolated mirror compares architecture diagrams and analyzes all four Action languages', t => {
  const mirrorDir = makeTempDir(t, 'archify-mirror-run-');
  buildMirror(mirrorDir);

  // The private CLI should only advertise commands available to the Action.
  const help = spawnSync(process.execPath, [path.join(mirrorDir, 'archify', 'bin', 'archify.mjs'), '--help'], {
    cwd: mirrorDir,
    encoding: 'utf8',
    timeout: 30_000,
    env: baseEnv,
  });
  assert.ifError(help.error);
  assert.equal(help.status, 0, `${help.stdout}\n${help.stderr}`);
  assert.match(help.stdout, /compare/);
  assert.doesNotMatch(help.stdout, /\b(?:mcp|story|explainer|pr|rust|cpp)\b/);

  // Compare produces delta HTML, light/dark SVGs, a receipt and a comment.
  const compareWs = makeTempDir(t, 'archify-mirror-cmp-');
  fs.writeFileSync(path.join(compareWs, 'base.json'), fixture('base'));
  fs.writeFileSync(path.join(compareWs, 'head.json'), fixture('head'));
  const compareArgs = [
    '--mode', 'compare',
    '--base-diagram', 'base.json',
    '--head-diagram', 'head.json',
    '--dry-run',
  ];
  const cmp = runMirrorAction(mirrorDir, compareWs, {}, compareArgs);
  const expectedVersion = JSON.parse(fs.readFileSync(path.join(repoRoot, 'archify', 'package.json'), 'utf8')).version;
  assert.equal(cmp.receipt.archifyVersion, expectedVersion);
  assert.equal(cmp.values['has-changes'], 'true');
  assert.equal(cmp.values['drift-status'], 'drift');
  assert.match(cmp.markdown, /<picture>/);
  assert.equal(cmp.receipt.commentSha256, createHash('sha256').update(cmp.markdown + '\n').digest('hex'));
  const deltaHtml = fs.readFileSync(path.join(compareWs, cmp.values['artifact-html']), 'utf8');
  assert.ok(deltaHtml.includes('data-view="delta"'));
  assert.doesNotMatch(deltaHtml, /class="snapshot-frame"|<iframe\b[^>]*\bsrcdoc\s*=/i);
  assert.ok(Buffer.byteLength(deltaHtml, 'utf8') < 1_000_000, `Expected lightweight delta HTML, got ${Buffer.byteLength(deltaHtml, 'utf8')} bytes`);
  assert.equal(cmp.values['pr-artifacts-published'], 'false');
  assert.equal(cmp.values['pr-artifact-urls'], '[]');
  for (const theme of ['light', 'dark']) {
    const svg = fs.readFileSync(path.join(compareWs, cmp.values[`svg-${theme}`]), 'utf8');
    assert.ok(assertCamoSafeSvg(svg).ok);
    assert.ok(svg.includes(`data-theme="${theme}"`));
  }

  // The architecture-only validator must still diagnose nested schema errors.
  const invalid = JSON.parse(fixture('head'));
  delete invalid.components[0].id;
  fs.writeFileSync(path.join(compareWs, 'head.json'), JSON.stringify(invalid));
  const failed = runMirrorAction(mirrorDir, compareWs, {}, compareArgs, 1);
  assert.equal(failed.values['drift-status'], 'error');
  assert.ok(failed.receipt.diagrams[0].failure.diagnostics.some(d => d.side === 'head' && d.code === 'schema/required'));

  // A tracked diagram also exercises prepare's nested deliver and diagram overlay.
  const tsRepo = initGitWorkspace(t);
  tsRepo.write('docs/architecture.json', fixture('head'));
  tsRepo.write('src/checkout/index.ts', 'import { b } from "../fraud/index";\nexport const a = b;\n');
  tsRepo.write('src/fraud/index.ts', 'export const b = 1;\n');
  const tsBase = tsRepo.commit('base');
  tsRepo.write('src/fraud/index.ts', 'import { a } from "../checkout/index";\nexport const b = a;\n');
  const tsHead = tsRepo.commit('feature');
  const tsResult = runMirrorAction(mirrorDir, tsRepo.root, {}, [
    '--mode', 'code-analysis',
    '--analysis-path', 'src',
    '--language', 'ts',
    '--diagram-path', 'docs/architecture.json',
    '--base-ref', tsBase,
    '--head-ref', tsHead,
    '--fail-on-drift', 'true',
    '--dry-run',
  ], 1);
  assert.equal(tsResult.values['drift-status'], 'drift');
  assert.ok(tsResult.receipt.analysis.regressions.some(item => item.code === 'coupling/import-cycle'));
  assert.equal(tsResult.receipt.analysis.componentDrift.summary.newUndeclared, 1);

  const repo = initGitWorkspace(t);
  repo.write('src/other.rs', 'fn main() {}\n');
  const writeSources = greeting => {
    repo.write('src/app.py', `def greet():\n    return "${greeting}"\n`);
    repo.write('-h/app.py', `def flag_dir():\n    return "${greeting}"\n`);
    repo.write('src/App.java', `class App { String greet() { return "${greeting}"; } }\n`);
    repo.write('src/App.kt', `fun greet(): String = "${greeting}"\n`);
  };
  writeSources('hi');
  const base = repo.commit('base');
  writeSources('hello');
  const head = repo.commit('feature');
  for (const language of ['py', 'java', 'kotlin']) {
    const { receipt, values } = runMirrorAction(mirrorDir, repo.root, {}, [
      '--mode', 'code-analysis', '--analysis-path', 'src', '--language', language,
      '--base-ref', base, '--head-ref', head, '--fail-on-drift', 'true', '--dry-run',
    ]);
    assert.equal(values['drift-status'], 'clean', language);
    assert.equal(receipt.analysis.language, language);
    assert.equal(receipt.analysis.changedSources, 1, language);
    assert.equal(receipt.analysis.coverage.files.analyzed, 1, language);
    assert.equal(receipt.analysis.after.functions, 1, language);
    assert.deepEqual(receipt.analysis.coverage.otherLanguages.map(item => item.adapter).sort(),
      ['java', 'kotlin', 'py'].filter(other => other !== language));
  }
  const flagDirResult = runMirrorAction(mirrorDir, repo.root, { INPUT_ANALYSIS_PATH: '-h' }, [
    '--mode', 'code-analysis', '--language', 'py',
    '--base-ref', base, '--head-ref', head, '--fail-on-drift', 'true', '--dry-run',
  ]);
  assert.equal(flagDirResult.values['drift-status'], 'clean');
  assert.equal(flagDirResult.receipt.analysis.language, 'py');
  assert.equal(flagDirResult.receipt.analysis.changedSources, 1);
  const unsupported = runMirrorAction(mirrorDir, repo.root, {}, [
    '--mode', 'code-analysis', '--language', 'rust', '--dry-run',
  ], 1);
  assert.match(unsupported.stderr, /Invalid language\. Choose ts, py, java, kotlin\./);
  assert.equal(unsupported.receipt, null);
});

test('packager skips untracked files and rejects symlinks and missing runtime dependencies', t => {
  const cloneDir = makeTempDir(t, 'archify-mirror-src-');
  const outsideFile = path.join(makeTempDir(t, 'archify-mirror-ext-'), 'secret.json');
  fs.writeFileSync(outsideFile, '{"secret":true}\n');

  execFileSync('git', ['clone', '--shared', '--no-checkout', repoRoot, cloneDir], {
    stdio: 'pipe',
    env: baseEnv,
  });
  // Exercise the staged layout during a move, even before the first commit.
  const tree = execFileSync('git', ['write-tree'], { cwd: repoRoot, encoding: 'utf8', env: baseEnv }).trim();
  execFileSync('git', ['-C', cloneDir, 'read-tree', '--reset', '-u', tree], {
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

  // Fail before writing a partial mirror, even for dependencies that the
  // Action only loads for a particular language or locale.
  fs.unlinkSync(symlinkPath);
  for (const rel of [
    'archify/modules/code-analysis/extract/kotlin/parse.mjs',
    'archify/modules/code-analysis/schemas/raw-facts.schema.json',
    'archify/locales/zh-CN.json',
    'archify/renderers/shared/generated-architecture.mjs',
    'integrations/github-action/mirror/check-html.mjs',
  ]) {
    const source = path.join(cloneDir, rel);
    fs.renameSync(source, source + '.hidden');
    const outDir = makeTempDir(t, 'archify-mirror-incomplete-');
    const incomplete = buildFromClone(outDir);
    assert.ifError(incomplete.error);
    assert.notEqual(incomplete.status, 0);
    assert.ok(incomplete.stderr.includes(rel), incomplete.stderr);
    assert.deepEqual(fs.readdirSync(outDir), []);
    fs.renameSync(source + '.hidden', source);
  }
});
