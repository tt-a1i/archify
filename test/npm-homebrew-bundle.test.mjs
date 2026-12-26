import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { DRAFT_EXAMPLE_PATHS } from '../archify/bin/cli/draft-guide.mjs';
import { NATIVE_DIAGRAM_TYPES } from '../archify/renderers/shared/diagram-types.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const npmPackager = path.join(repoRoot, 'scripts', 'build-npm-packages.mjs');
const formulaBuilder = path.join(repoRoot, 'scripts', 'build-homebrew-formula.mjs');
const fixtureDiagram = path.join(repoRoot, 'archify', 'examples', 'web-app.architecture.json');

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

function collectRelativePaths(root) {
  const results = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(abs);
      } else {
        results.push(path.relative(root, abs).split(path.sep).join('/'));
      }
    }
  };
  walk(root);
  return results;
}

function collectFileDigests(root) {
  return collectRelativePaths(root).map((rel) => {
    const data = fs.readFileSync(path.join(root, ...rel.split('/')));
    return [rel, createHash('sha256').update(data).digest('hex'), data.length];
  });
}

function assertCleanPackageContents(pkgDir, label, { allowCliExtras = false } = {}) {
  const files = collectRelativePaths(pkgDir);
  assert.ok(files.length > 0, `${label} must contain files`);
  const forbiddenPatterns = [
    /(^|\/)(?:website|test|node_modules)\//,
    /\.ts$/,
    /\/tsconfig\.json$/,
    /package-lock\.json$/,
    /\.DS_Store$/,
  ];
  if (!allowCliExtras) {
    forbiddenPatterns.push(/(^|\/)docs\//);
    forbiddenPatterns.push(/\/examples\//);
  } else {
    forbiddenPatterns.push(/^docs\//);
    forbiddenPatterns.push(/^examples\/.*\.html$/);
  }
  for (const forbidden of forbiddenPatterns) {
    const matches = files.filter((rel) => forbidden.test(rel));
    assert.deepEqual(matches, [], `${label} contains forbidden files matching ${forbidden}`);
  }
  const exampleFiles = files.filter((rel) => rel.startsWith('examples/'));
  if (!allowCliExtras) {
    assert.deepEqual(
      exampleFiles,
      [...DRAFT_EXAMPLE_PATHS].sort(),
      `${label} must include only the draft template examples required by archify_get_template`,
    );
  } else {
    assert.ok(files.includes('examples/web-app.architecture.json'), `${label} must include examples/web-app.architecture.json`);
    assert.ok(
      files.includes('modules/code-analysis/docs/FUNCTION-ANALYSIS.md'),
      `${label} must include modules/code-analysis/docs/FUNCTION-ANALYSIS.md`,
    );
    assert.ok(
      files.includes('modules/code-analysis/docs/USAGE.md'),
      `${label} must include modules/code-analysis/docs/USAGE.md`,
    );
  }
  for (const legal of ['LICENSE', 'LICENSE-MIT', 'NOTICE', 'THIRD_PARTY_NOTICES.md', 'assets/JetBrainsMono-OFL.txt']) {
    assert.ok(files.includes(legal), `${label} is missing legal file ${legal}`);
  }
  assert.ok(
    fs.readFileSync(path.join(pkgDir, 'LICENSE')).equals(fs.readFileSync(path.join(repoRoot, 'LICENSE'))),
    `${label} LICENSE must byte-match repo LICENSE`,
  );
  const readme = fs.readFileSync(path.join(pkgDir, 'README.md'), 'utf8');
  assert.ok(readme.includes('https://archify.si'), `${label} README must link to https://archify.si`);
  assert.equal(readme.includes('tt-a1i.github.io'), false, `${label} README must not contain tt-a1i.github.io`);
}

test('build-npm-packages stages deterministic, compliant, executable @tt-a1i/archify and @tt-a1i/archify-mcp packages', (t) => {
  const outDir = makeTempDir(t, 'archify-npm-stage-');
  const build = spawnSync(process.execPath, [npmPackager, '--out', outDir], {
    cwd: repoRoot,
    encoding: 'utf8',
    timeout: 60_000,
    env: baseEnv,
  });
  assert.ifError(build.error);
  assert.equal(build.status, 0, `${build.stdout}\n${build.stderr}`);
  const summary = JSON.parse(build.stdout.trim());

  const sourcePkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'archify', 'package.json'), 'utf8'));
  const serverJson = JSON.parse(fs.readFileSync(path.join(repoRoot, 'server.json'), 'utf8'));

  const cliDir = path.join(outDir, 'archify');
  const mcpDir = path.join(outDir, 'archify-mcp');

  assert.equal(summary.version, sourcePkg.version);
  assert.equal(summary.packages.archify.name, '@tt-a1i/archify');
  assert.equal(summary.packages.archifyMcp.name, '@tt-a1i/archify-mcp');

  const cliManifest = JSON.parse(fs.readFileSync(path.join(cliDir, 'package.json'), 'utf8'));
  assert.equal(cliManifest.name, '@tt-a1i/archify');
  assert.equal(cliManifest.version, sourcePkg.version);
  assert.equal(cliManifest.license, 'Apache-2.0');
  assert.equal(cliManifest.homepage, 'https://archify.si');
  assert.equal(cliManifest.bin?.archify, 'bin/archify.mjs');
  assert.equal(cliManifest.publishConfig?.access, 'public');
  assert.equal(cliManifest.dependencies, undefined);
  for (const kw of ['ai-agent', 'architecture-diagram', 'claude-code', 'codex', 'cursor', 'mermaid-alternative', 'excalidraw', 'pptx', 'mcp']) {
    assert.ok(cliManifest.keywords.includes(kw), `CLI manifest missing keyword: ${kw}`);
  }
  assert.equal(JSON.stringify(cliManifest).includes('tt-a1i.github.io'), false);

  const mcpManifest = JSON.parse(fs.readFileSync(path.join(mcpDir, 'package.json'), 'utf8'));
  assert.equal(mcpManifest.name, '@tt-a1i/archify-mcp');
  assert.equal(mcpManifest.version, sourcePkg.version);
  assert.equal(mcpManifest.mcpName, serverJson.name);
  assert.equal(mcpManifest.license, 'Apache-2.0');
  assert.equal(mcpManifest.homepage, 'https://archify.si');
  assert.equal(mcpManifest.bin?.['archify-mcp'], 'bin/archify-mcp.mjs');
  assert.equal(mcpManifest.publishConfig?.access, 'public');
  assert.equal(mcpManifest.dependencies, undefined);
  assert.equal(JSON.stringify(mcpManifest).includes('tt-a1i.github.io'), false);

  assertCleanPackageContents(cliDir, '@tt-a1i/archify', { allowCliExtras: true });
  assertCleanPackageContents(mcpDir, '@tt-a1i/archify-mcp', { allowCliExtras: false });

  // Execute staged CLI --help and validate from an unrelated working directory.
  const runCwd = makeTempDir(t, 'archify-npm-cwd-');
  const help = spawnSync(process.execPath, [path.join(cliDir, cliManifest.bin.archify), '--help'], {
    cwd: runCwd,
    encoding: 'utf8',
    timeout: 30_000,
    env: baseEnv,
  });
  assert.ifError(help.error);
  assert.equal(help.status, 0, `${help.stdout}\n${help.stderr}`);
  assert.match(help.stdout, /validate/);
  assert.match(help.stdout, /render/);
  assert.match(help.stdout, /mcp/);

  const validate = spawnSync(
    process.execPath,
    [path.join(cliDir, cliManifest.bin.archify), 'validate', 'architecture', fixtureDiagram, '--json'],
    { cwd: runCwd, encoding: 'utf8', timeout: 30_000, env: baseEnv },
  );
  assert.ifError(validate.error);
  assert.equal(validate.status, 0, `${validate.stdout}\n${validate.stderr}`);
  const validatePayload = JSON.parse(validate.stdout.trim());
  assert.equal(validatePayload.ok, true);

  // Installed CLI must pass doctor, serve bundled draft guides, and resolve code-analysis workflow docs.
  const doctor = spawnSync(
    process.execPath,
    [path.join(cliDir, cliManifest.bin.archify), 'doctor'],
    { cwd: runCwd, encoding: 'utf8', timeout: 30_000, env: baseEnv },
  );
  assert.ifError(doctor.error);
  assert.equal(doctor.status, 0, `${doctor.stdout}\n${doctor.stderr}`);
  assert.match(doctor.stdout, /Archify is ready\./);

  const guide = spawnSync(
    process.execPath,
    [path.join(cliDir, cliManifest.bin.archify), 'guide', '--draft', 'architecture', '--json'],
    { cwd: runCwd, encoding: 'utf8', timeout: 30_000, env: baseEnv },
  );
  assert.ifError(guide.error);
  assert.equal(guide.status, 0, `${guide.stdout}\n${guide.stderr}`);
  const guidePayload = JSON.parse(guide.stdout.trim());
  assert.equal(guidePayload.ok, true);
  assert.equal(guidePayload.example?.diagram_type, 'architecture');

  const questionEntry = path.join(runCwd, 'sample.mjs');
  fs.writeFileSync(questionEntry, 'export function greet() { return "hi"; }\n');
  const question = spawnSync(
    process.execPath,
    [
      path.join(cliDir, cliManifest.bin.archify),
      'code-analysis',
      'task',
      '--question',
      'What does greet return?',
      '--entry',
      'sample.mjs',
      '--root',
      runCwd,
      '--json',
    ],
    { cwd: runCwd, encoding: 'utf8', timeout: 30_000, env: baseEnv },
  );
  assert.ifError(question.error);
  // Without pre-extracted raw-facts.json, task --question reports incomplete orientation (exit 1)
  // while still pointing to the bundled FUNCTION-ANALYSIS.md workflow.
  assert.equal(question.status, 1, `${question.stdout}\n${question.stderr}`);
  const questionPayload = JSON.parse(question.stdout.trim());
  assert.equal(questionPayload.status, 'incomplete');
  assert.equal(questionPayload.command, 'task');
  assert.equal(questionPayload.action, 'question');
  assert.equal(
    questionPayload.workflow,
    path.join(cliDir, 'modules', 'code-analysis', 'docs', 'FUNCTION-ANALYSIS.md'),
  );
  assert.ok(fs.existsSync(questionPayload.workflow), `Missing workflow: ${questionPayload.workflow}`);
  // Walk all relative .md/.json links transitively starting from FUNCTION-ANALYSIS.md.
  const visitedDocs = new Set();
  const docQueue = [questionPayload.workflow];
  while (docQueue.length > 0) {
    const current = docQueue.shift();
    if (visitedDocs.has(current)) continue;
    visitedDocs.add(current);
    const markdown = fs.readFileSync(current, 'utf8');
    for (const match of markdown.matchAll(/\]\(([^)#]+\.(?:md|json))(?:#[^)]*)?\)/g)) {
      const target = match[1];
      if (/^https?:\/\//.test(target)) continue;
      const linked = path.resolve(path.dirname(current), target);
      assert.ok(fs.existsSync(linked), `Broken doc link "${target}" in ${path.relative(cliDir, current)}`);
      if (linked.endsWith('.md') && !visitedDocs.has(linked)) docQueue.push(linked);
    }
  }

  // Execute real stdio JSON-RPC initialize + tools/list + archify_get_template on the staged @tt-a1i/archify-mcp binary.
  const mcpInput = [
    JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: { name: 'npm-bundle-test', version: '1.0.0' },
      },
    }),
    JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }),
    ...NATIVE_DIAGRAM_TYPES.map((type, idx) => JSON.stringify({
      jsonrpc: '2.0',
      id: 10 + idx,
      method: 'tools/call',
      params: { name: 'archify_get_template', arguments: { type, detail: 'minimal' } },
    })),
  ].join('\n') + '\n';

  const mcpRun = spawnSync(process.execPath, [path.join(mcpDir, mcpManifest.bin['archify-mcp'])], {
    cwd: runCwd,
    input: mcpInput,
    encoding: 'utf8',
    timeout: 30_000,
    env: baseEnv,
  });
  assert.ifError(mcpRun.error);
  assert.equal(mcpRun.status, 0, `${mcpRun.stdout}\n${mcpRun.stderr}`);

  const responses = mcpRun.stdout.trim().split('\n').map((line) => JSON.parse(line));
  assert.equal(responses.length, 2 + NATIVE_DIAGRAM_TYPES.length);
  const byId = new Map(responses.map((r) => [r.id, r]));
  assert.equal(byId.get(1)?.result.serverInfo.name, 'archify-mcp');
  assert.equal(byId.get(1)?.result.serverInfo.version, sourcePkg.version);
  const toolNames = byId.get(2).result.tools.map((tool) => tool.name);
  const mcpReadme = fs.readFileSync(path.join(mcpDir, 'README.md'), 'utf8');
  for (const expectedTool of [
    'archify_get_template',
    'archify_validate',
    'archify_render',
    'archify_finalize',
    'archify_export_excalidraw',
    'archify_code_analysis',
    'archify_story_pptx',
    'archify_compare',
  ]) {
    assert.ok(toolNames.includes(expectedTool), `MCP binary missing tool: ${expectedTool}`);
    assert.ok(mcpReadme.includes(`\`${expectedTool}\``), `MCP package README missing tool: ${expectedTool}`);
  }
  for (let i = 0; i < NATIVE_DIAGRAM_TYPES.length; i += 1) {
    const type = NATIVE_DIAGRAM_TYPES[i];
    const resp = byId.get(10 + i);
    assert.ok(resp, `Missing JSON-RPC response for archify_get_template(${type})`);
    assert.notEqual(resp.result?.isError, true, `archify_get_template(${type}) failed: ${JSON.stringify(resp)}`);
    const payload = JSON.parse(resp.result.content[0].text);
    assert.equal(payload.ok, true, `archify_get_template(${type}) returned ok!=true`);
    assert.equal(payload.type, type);
    assert.ok(payload.template && typeof payload.template === 'object', `archify_get_template(${type}) missing template`);
  }

  // Second run into a separate temp directory must produce byte-identical packages.
  const outDirB = makeTempDir(t, 'archify-npm-stage-b-');
  const buildB = spawnSync(process.execPath, [npmPackager, '--out', outDirB], {
    cwd: repoRoot,
    encoding: 'utf8',
    timeout: 60_000,
    env: baseEnv,
  });
  assert.ifError(buildB.error);
  assert.equal(buildB.status, 0, `${buildB.stdout}\n${buildB.stderr}`);
  assert.deepEqual(collectFileDigests(cliDir), collectFileDigests(path.join(outDirB, 'archify')));
  assert.deepEqual(collectFileDigests(mcpDir), collectFileDigests(path.join(outDirB, 'archify-mcp')));

  // Must refuse to overwrite a non-empty output directory.
  const refuseOverwrite = spawnSync(process.execPath, [npmPackager, '--out', outDir], {
    cwd: repoRoot,
    encoding: 'utf8',
    env: baseEnv,
  });
  assert.notEqual(refuseOverwrite.status, 0);
  assert.match(refuseOverwrite.stderr, /must be empty/);
});

test('build-npm-packages refuses symlinks and skips untracked files', (t) => {
  const cloneDir = makeTempDir(t, 'archify-npm-clone-');
  const outsideFile = path.join(makeTempDir(t, 'archify-npm-ext-'), 'secret.json');
  fs.writeFileSync(outsideFile, '{"secret":true}\n');

  execFileSync('git', ['clone', '--shared', '--no-checkout', repoRoot, cloneDir], { stdio: 'pipe', env: baseEnv });
  execFileSync('git', ['-C', cloneDir, 'checkout', '--quiet', 'HEAD'], { stdio: 'pipe', env: baseEnv });

  // Untracked file inside archify/locales must not enter staged packages.
  fs.writeFileSync(path.join(cloneDir, 'archify', 'locales', 'untracked-test.json'), '{"skip":true}\n');
  const outClean = makeTempDir(t, 'archify-npm-clean-');
  const okRun = spawnSync(process.execPath, [npmPackager, '--root', cloneDir, '--out', outClean], {
    cwd: repoRoot,
    encoding: 'utf8',
    timeout: 60_000,
    env: baseEnv,
  });
  assert.ifError(okRun.error);
  assert.equal(okRun.status, 0, `${okRun.stdout}\n${okRun.stderr}`);
  assert.equal(fs.existsSync(path.join(outClean, 'archify', 'locales', 'untracked-test.json')), false);
  assert.equal(fs.existsSync(path.join(outClean, 'archify-mcp', 'locales', 'untracked-test.json')), false);

  // Symlinked tracked file must fail closed.
  const target = path.join(cloneDir, 'archify', 'brand-marks', 'catalog.json');
  fs.unlinkSync(target);
  fs.symlinkSync(outsideFile, target);
  const outSym = makeTempDir(t, 'archify-npm-sym-');
  const symRun = spawnSync(process.execPath, [npmPackager, '--root', cloneDir, '--out', outSym], {
    cwd: repoRoot,
    encoding: 'utf8',
    timeout: 60_000,
    env: baseEnv,
  });
  assert.notEqual(symRun.status, 0);
  assert.match(symRun.stderr, /symlink/i);
});

test('build-homebrew-formula generates valid Ruby formula with required fields and rejects unsafe inputs', (t) => {
  const outDir = makeTempDir(t, 'archify-brew-');
  const formulaPath = path.join(outDir, 'Formula', 'archify.rb');
  const sha = 'a'.repeat(64);
  const url = 'https://registry.npmjs.org/@tt-a1i/archify/-/archify-3.4.1.tgz';

  const run = spawnSync(
    process.execPath,
    [formulaBuilder, '--version', '3.4.1', '--url', url, '--sha256', sha, '--out', formulaPath],
    { cwd: repoRoot, encoding: 'utf8', env: baseEnv },
  );
  assert.ifError(run.error);
  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);

  const formula = fs.readFileSync(formulaPath, 'utf8');
  assert.match(formula, /^class Archify < Formula/m);
  assert.match(formula, /desc ".+"/);
  assert.match(formula, /homepage "https:\/\/archify\.si"/);
  assert.match(formula, new RegExp(`url "${url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`));
  assert.match(formula, new RegExp(`sha256 "${sha}"`));
  assert.match(formula, /license "Apache-2\.0"/);
  assert.match(formula, /depends_on "node"/);
  assert.match(formula, /def install\b/);
  assert.match(formula, /def test\b|test do\b/);
  assert.equal(formula.includes('tt-a1i.github.io'), false);

  // Validate Ruby syntax when ruby is available on the runner.
  const rubyCheck = spawnSync('ruby', ['-c', formulaPath], { encoding: 'utf8', env: baseEnv });
  if (!rubyCheck.error) {
    assert.equal(rubyCheck.status, 0, `${rubyCheck.stdout}\n${rubyCheck.stderr}`);
  }

  // Prerelease npm tarballs (e.g. 3.4.1-dev.1) must always emit an explicit version field
  // because Homebrew's URL parser does not recognize `-dev.N` suffixes.
  const devFormulaPath = path.join(outDir, 'dev.rb');
  const devUrl = 'https://registry.npmjs.org/@tt-a1i/archify/-/archify-3.4.1-dev.1.tgz';
  const devRun = spawnSync(
    process.execPath,
    [formulaBuilder, '--version', '3.4.1-dev.1', '--url', devUrl, '--sha256', sha, '--out', devFormulaPath],
    { cwd: repoRoot, encoding: 'utf8', env: baseEnv },
  );
  assert.equal(devRun.status, 0, `${devRun.stdout}\n${devRun.stderr}`);
  const devFormula = fs.readFileSync(devFormulaPath, 'utf8');
  assert.match(devFormula, /version "3\.4\.1-dev\.1"/);
  const devRubyCheck = spawnSync('ruby', ['-c', devFormulaPath], { encoding: 'utf8', env: baseEnv });
  if (!devRubyCheck.error) {
    assert.equal(devRubyCheck.status, 0, `${devRubyCheck.stdout}\n${devRubyCheck.stderr}`);
  }

  // Non-standard URLs should emit an explicit version field.
  const customFormulaPath = path.join(outDir, 'custom.rb');
  const customRun = spawnSync(
    process.execPath,
    [formulaBuilder, '--version', '3.4.1', '--url', 'https://archify.si/releases/latest-cli', '--sha256', sha, '--out', customFormulaPath],
    { cwd: repoRoot, encoding: 'utf8', env: baseEnv },
  );
  assert.equal(customRun.status, 0, `${customRun.stdout}\n${customRun.stderr}`);
  assert.match(fs.readFileSync(customFormulaPath, 'utf8'), /version "3\.4\.1"/);

  // Reject unsafe or invalid inputs (leading v, empty SemVer identifiers, http://, injection, bad sha256).
  for (const args of [
    ['--version', 'v3.4.1', '--url', url, '--sha256', sha, '--out', path.join(outDir, 'bad1.rb')],
    ['--version', '3.4.1-..', '--url', url, '--sha256', sha, '--out', path.join(outDir, 'bad1b.rb')],
    ['--version', '3.4.1+..', '--url', url, '--sha256', sha, '--out', path.join(outDir, 'bad1c.rb')],
    ['--version', '3.4.1-01', '--url', url, '--sha256', sha, '--out', path.join(outDir, 'bad1d.rb')],
    ['--version', '3.4.1', '--url', 'http://example.com/a.tgz', '--sha256', sha, '--out', path.join(outDir, 'bad2.rb')],
    ['--version', '3.4.1', '--url', 'https://example.com/#{system("id")}.tgz', '--sha256', sha, '--out', path.join(outDir, 'bad3.rb')],
    ['--version', '3.4.1', '--url', url, '--sha256', 'not-a-sha', '--out', path.join(outDir, 'bad4.rb')],
  ]) {
    const bad = spawnSync(process.execPath, [formulaBuilder, ...args], { encoding: 'utf8', env: baseEnv });
    assert.notEqual(bad.status, 0, `Expected failure for ${args.join(' ')}`);
  }
});
