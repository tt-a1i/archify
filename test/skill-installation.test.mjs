import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { stageCleanSkill } from '../scripts/stage-clean-skill.mjs';
import { packageArchiveForTest } from '../scripts/package-archive.mjs';
import { stageSkillDistribution } from '../website/scripts/stage-skill-distribution.mjs';

const require = createRequire(import.meta.url);
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const skillsPackage = require.resolve('skills/package.json');
const skillsCli = path.join(path.dirname(skillsPackage), 'bin', 'cli.mjs');
const [major, minor] = process.versions.node.split('.').map(Number);
// Only the external Skills CLI needs Node >=22.20. Keep Archify, the
// archive writer and installed commands on the runtime under test.
const installerNode = major > 22 || (major === 22 && minor >= 20)
  ? process.execPath : process.env.ARCHIFY_SKILLS_NODE || 'node';

function metadata(content) {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  assert.ok(match, 'Skill must start with delimited YAML frontmatter');
  const data = parse(match[1]);
  assert.equal(data.name, 'archify');
  assert.equal(typeof data.description, 'string');
  assert.ok(data.description.trim());
  return data;
}

function extractArchive(t, destination) {
  fs.mkdirSync(destination, { recursive: true });
  const archive = packageArchiveForTest(t, repoRoot);
  // Avoid loading the PowerShell 7 Archive module in Windows PowerShell 5.1
  // when the test process inherits PSModulePath from a pwsh parent.
  const result = process.platform === 'win32'
    ? spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      "$ErrorActionPreference = 'Stop'; Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::ExtractToDirectory($env:ARCHIFY_TEST_ARCHIVE, $env:ARCHIFY_TEST_EXTRACT)"], {
      encoding: 'utf8',
      env: { ...process.env, ARCHIFY_TEST_ARCHIVE: archive, ARCHIFY_TEST_EXTRACT: destination },
    })
    : spawnSync('unzip', ['-q', archive, '-d', destination], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.error?.message || `${result.stdout}\n${result.stderr}`);
}

let sharedExtractedArchive;
function getExtractedArchive(t) {
  if (sharedExtractedArchive) return sharedExtractedArchive;
  const destination = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-shared-archive-'));
  process.once('exit', () => fs.rmSync(destination, { recursive: true, force: true }));
  extractArchive(t, destination);
  sharedExtractedArchive = destination;
  return destination;
}

test('distributed ZIP carries the same valid Skill frontmatter as source', (t) => {
  const extracted = getExtractedArchive(t);
  const source = fs.readFileSync(path.join(repoRoot, 'archify', 'SKILL.md'), 'utf8');
  const packaged = fs.readFileSync(path.join(extracted, 'archify', 'SKILL.md'), 'utf8');
  assert.equal(packaged, source, 'the selected ZIP must contain the current Skill instructions');
  assert.deepEqual(metadata(packaged), metadata(source));
  assert.deepEqual(metadata(packaged.replace(/\r?\n/g, '\r\n')), metadata(source));
});

test('real Skills CLI keeps source and ZIP installs scoped to the requested Skill', async (t) => {
  assert.equal(JSON.parse(fs.readFileSync(skillsPackage, 'utf8')).version, '1.7.0');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-skills-install-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const source = path.join(tmp, 'source');
  const archive = getExtractedArchive(t);
  const isolatedHome = path.join(tmp, 'home');
  // Use the repository's tracked-file stager: no node_modules, local Skills,
  // symlinks, or other developer files enter the installation source.
  stageCleanSkill({ repoRoot, destination: path.join(source, 'archify') });
  fs.cpSync(path.join(repoRoot, 'archify-pr'), path.join(source, 'archify-pr'), { recursive: true });
  for (const internal of fs.readdirSync(path.join(repoRoot, '.agents', 'skills'))) {
    const skill = path.join('.agents', 'skills', internal, 'SKILL.md');
    fs.mkdirSync(path.dirname(path.join(source, skill)), { recursive: true });
    fs.copyFileSync(path.join(repoRoot, skill), path.join(source, skill));
  }
  function environment(extra = {}) {
    const env = {
      ...process.env,
      HOME: isolatedHome,
      USERPROFILE: isolatedHome,
      INSTALL_INTERNAL_SKILLS: '0',
      DISABLE_TELEMETRY: '1',
      DO_NOT_TRACK: '1',
      XDG_STATE_HOME: path.join(tmp, 'state'),
      NO_COLOR: '1',
      ...extra,
    };
    if (!('ARCHIFY_BIN' in extra)) delete env.ARCHIFY_BIN;
    return env;
  }
  let sequence = 0;
  function createTarget(name) {
    const cwd = path.join(tmp, name ?? `target-${sequence++}`);
    fs.mkdirSync(cwd);
    return cwd;
  }
  function invoke(sourcePath, flags, target = createTarget()) {
    // The CLI exits immediately after listing hundreds of archive entries.
    // A file keeps its final discovery lines from being lost in a buffered pipe.
    const log = path.join(tmp, 'installer.log');
    const fd = fs.openSync(log, 'w');
    let result;
    try {
      result = spawnSync(installerNode, [skillsCli, 'add', sourcePath, ...flags], {
        cwd: target, timeout: 30_000, env: environment(), stdio: ['ignore', fd, fd],
      });
    } finally {
      fs.closeSync(fd);
    }
    const output = fs.readFileSync(log, 'utf8')
      .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '');
    assert.ifError(result.error);
    return { ...result, cwd: target, output };
  }
  function installedNames(cwd) {
    const directory = path.join(cwd, '.agents', 'skills');
    return fs.existsSync(directory) ? fs.readdirSync(directory).sort() : [];
  }
  function install(sourcePath, selection = [], target = createTarget()) {
    return invoke(sourcePath, [...selection, '--agent', 'codex', '--copy', '--yes'], target);
  }
  function installedSkill(cwd, name) {
    return path.join(cwd, '.agents', 'skills', name);
  }
  function runWrapper(cwd, name, args, extraEnv = {}) {
    return spawnSync(process.execPath,
      [path.join(installedSkill(cwd, name), 'bin', 'archify-pr.mjs'), ...args], {
        cwd, encoding: 'utf8', timeout: 30_000,
        env: environment({ ARCHIFY_UPDATE_CHECK_DISABLED: '1', ...extraEnv }),
      });
  }
  function assertDoctor(cwd) {
    const result = spawnSync(process.execPath,
      [path.join(installedSkill(cwd, 'archify'), 'bin', 'archify.mjs'), 'doctor'], {
        cwd: installedSkill(cwd, 'archify'), encoding: 'utf8', timeout: 30_000,
        env: environment({ ARCHIFY_UPDATE_CHECK_DISABLED: '1' }),
      });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Archify is ready\./);
  }
  function writePack(cwd) {
    const directory = path.join(cwd, 'pack');
    fs.mkdirSync(directory);
    fs.writeFileSync(path.join(directory, 'topology.json'), JSON.stringify({
      schema_version: 1,
      diagram_type: 'architecture',
      meta: { title: 'Checkout topology', output: 'out/topology.html' },
      components: [{ id: 'api', label: 'Checkout API', type: 'backend', pos: [40, 60], size: [130, 60] }],
      connections: [],
    }, null, 2));
    const manifest = path.join(directory, 'pr-pack.json');
    fs.writeFileSync(manifest, JSON.stringify({
      schema_version: 1,
      kind: 'pr-pack',
      title: 'Checkout topology',
      summary: 'Fixture pack for wrapper pass-through.',
      views: [{ id: 'topology', title: 'Service topology', type: 'architecture', input: 'topology.json' }],
    }, null, 2));
    return manifest;
  }

  await t.test('ZIP: default and full-depth discovery expose only archify', () => {
    for (const flags of [['--list'], ['--list', '--full-depth']]) {
      const result = invoke(archive, flags);
      assert.equal(result.status, 0, result.output);
      assert.match(result.output, /Found 1 skill\b/);
      assert.match(result.output, /Available Skills[\s\S]*\barchify\b/);
      assert.doesNotMatch(result.output, /archify-review|archify-tuning|archify-pr|YAML parse error/);
      assert.deepEqual(installedNames(result.cwd), []);
    }
  });
  await t.test('ZIP: explicit and unfiltered --yes installs copy only archify', () => {
    for (const selection of [['--skill', 'archify'], [], ['--skill', '*']]) {
      const result = install(archive, selection);
      assert.equal(result.status, 0, result.output);
      assert.deepEqual(installedNames(result.cwd), ['archify']);
      const lock = JSON.parse(fs.readFileSync(path.join(result.cwd, 'skills-lock.json'), 'utf8'));
      assert.deepEqual(Object.keys(lock.skills), ['archify']);
      const installed = installedSkill(result.cwd, 'archify');
      metadata(fs.readFileSync(path.join(installed, 'SKILL.md'), 'utf8'));
      assert.equal(fs.lstatSync(installed).isSymbolicLink(), false);
      assertDoctor(result.cwd);
    }
  });
  await t.test('source: discovery exposes the public core and companion Skills only', () => {
    for (const flags of [['--list'], ['--list', '--full-depth']]) {
      const result = invoke(source, flags);
      assert.equal(result.status, 0, result.output);
      assert.match(result.output, /Found 2 skills\b/);
      assert.match(result.output, /Available Skills[\s\S]*\barchify\b[\s\S]*\barchify-pr\b/);
      assert.doesNotMatch(result.output, /archify-review|archify-tuning|YAML parse error/);
      assert.deepEqual(installedNames(result.cwd), []);
    }
  });
  await t.test('source: --skill archify still installs only the core Skill', () => {
    const result = install(source, ['--skill', 'archify']);
    assert.equal(result.status, 0, result.output);
    assert.deepEqual(installedNames(result.cwd), ['archify']);
    const lock = JSON.parse(fs.readFileSync(path.join(result.cwd, 'skills-lock.json'), 'utf8'));
    assert.deepEqual(Object.keys(lock.skills), ['archify']);
    assertDoctor(result.cwd);
  });
  await t.test('source: unfiltered installs and * include both public Skills', () => {
    for (const selection of [[], ['--skill', '*']]) {
      const result = install(source, selection);
      assert.equal(result.status, 0, result.output);
      assert.deepEqual(installedNames(result.cwd), ['archify', 'archify-pr']);
      const lock = JSON.parse(fs.readFileSync(path.join(result.cwd, 'skills-lock.json'), 'utf8'));
      assert.deepEqual(Object.keys(lock.skills).sort(), ['archify', 'archify-pr']);
    }
  });
  await t.test('source: --skill archify --skill archify-pr installs both public Skills in one command', () => {
    const result = install(source, ['--skill', 'archify', '--skill', 'archify-pr']);
    assert.equal(result.status, 0, result.output);
    assert.deepEqual(installedNames(result.cwd), ['archify', 'archify-pr']);
    const lock = JSON.parse(fs.readFileSync(path.join(result.cwd, 'skills-lock.json'), 'utf8'));
    assert.deepEqual(Object.keys(lock.skills).sort(), ['archify', 'archify-pr']);
    assertDoctor(result.cwd);
  });
  await t.test('source: --skill archify-pr installs the companion alone', () => {
    const result = install(source, ['--skill', 'archify-pr']);
    assert.equal(result.status, 0, result.output);
    assert.deepEqual(installedNames(result.cwd), ['archify-pr']);
    const lock = JSON.parse(fs.readFileSync(path.join(result.cwd, 'skills-lock.json'), 'utf8'));
    assert.deepEqual(Object.keys(lock.skills), ['archify-pr']);
    const installed = installedSkill(result.cwd, 'archify-pr');
    assert.equal(fs.lstatSync(installed).isSymbolicLink(), false);
    assert.equal(fs.existsSync(path.join(installed, 'bin', 'archify-pr.mjs')), true);
    assert.equal(fs.existsSync(path.join(installed, 'references', 'pr-workflow.md')), true);
  });
  await t.test('companion alone fails closed with archify-pr/core-skill-missing', () => {
    const cwd = createTarget('no-core');
    install(source, ['--skill', 'archify-pr'], cwd);
    const json = runWrapper(cwd, 'archify-pr', ['doctor', '--json']);
    assert.notEqual(json.status, 0);
    const receipt = JSON.parse(json.stdout);
    assert.equal(receipt.schemaVersion, 1);
    assert.equal(receipt.ok, false);
    assert.equal(receipt.command, 'archify-pr');
    assert.equal(receipt.diagnostics[0].code, 'archify-pr/core-skill-missing');
    const fixes = receipt.diagnostics[0].supportedFixes.join('\n');
    assert.match(fixes, /https:\/\/archify\.si\/start#install/);
    assert.match(fixes, /npx -y skills@latest add https:\/\/archify\.si --skill archify --copy/);
    assert.match(fixes, /npx -y skills@latest add https:\/\/archify\.si --skill archify --global --copy/);
    assert.doesNotMatch(fixes, /<agent>/, 'suggested repair must not emit unescaped shell redirection placeholders');
    assert.deepEqual(installedNames(cwd), ['archify-pr']);
    const text = runWrapper(cwd, 'archify-pr', ['doctor']);
    assert.notEqual(text.status, 0);
    assert.match(text.stderr, /archify-pr\/core-skill-missing|archify-pr: The archify core Skill was not found/);
    assert.deepEqual(installedNames(cwd), ['archify-pr']);
    const badBin = runWrapper(cwd, 'archify-pr', ['doctor', '--json'], {
      ARCHIFY_BIN: path.join(cwd, 'missing-archify.mjs'),
    });
    assert.notEqual(badBin.status, 0);
    assert.equal(JSON.parse(badBin.stdout).diagnostics[0].code, 'archify-pr/core-skill-missing');
    const explicitBin = runWrapper(cwd, 'archify-pr', ['--help'], {
      ARCHIFY_BIN: path.join(repoRoot, 'archify', 'bin', 'archify.mjs'),
    });
    assert.equal(explicitBin.status, 0, explicitBin.stderr);
    assert.match(explicitBin.stdout, /Usage:/);

    const guide = runWrapper(cwd, 'archify-pr', ['--review-guide'], {
      ARCHIFY_BIN: path.join(repoRoot, 'archify', 'bin', 'archify.mjs'),
    });
    assert.equal(guide.status, 0, guide.stderr);
    assert.equal(guide.stdout.trim(), fs.realpathSync(path.join(repoRoot, 'archify', 'references', 'pr-review.md')));
  });
  await t.test('installed companion delegates to a sibling core Skill', () => {
    const cwd = createTarget('dual');
    assert.equal(install(source, ['--skill', 'archify'], cwd).status, 0);
    assert.equal(install(source, ['--skill', 'archify-pr'], cwd).status, 0);
    assert.deepEqual(installedNames(cwd), ['archify', 'archify-pr']);
    const help = runWrapper(cwd, 'archify-pr', ['--help']);
    assert.equal(help.status, 0, help.stderr);
    assert.match(help.stdout, /Usage:/);
    const doctor = runWrapper(cwd, 'archify-pr', ['doctor']);
    assert.equal(doctor.status, 0, doctor.stderr);
    assert.match(doctor.stdout, /Archify is ready\./);
    const validate = runWrapper(cwd, 'archify-pr', ['pr', 'validate', writePack(cwd), '--json']);
    assert.equal(validate.status, 0, validate.stderr);
    assert.equal(JSON.parse(validate.stdout).ok, true);

    const file = path.join(installedSkill(cwd, 'archify'), 'references', 'pr-review.md');
    const guide = runWrapper(cwd, 'archify-pr', ['--review-guide']);
    assert.equal(guide.status, 0, guide.stderr);
    assert.equal(guide.stdout.trim(), fs.realpathSync(file));

    fs.unlinkSync(file);
    const missing = runWrapper(cwd, 'archify-pr', ['--review-guide']);
    assert.equal(missing.status, 1);
    assert.match(missing.stderr, /archify-pr\/review-guide-missing/);
    assert.equal(missing.stdout, '');
  });
  await t.test('maintainers can still explicitly select the internal review Skill', () => {
    const result = install(source, ['--skill', 'archify-review']);
    assert.equal(result.status, 0, result.output);
    assert.deepEqual(installedNames(result.cwd), ['archify-review']);
  });
  await t.test('malformed core frontmatter fails explicit selection and never falls back to internal skills', () => {
    const file = path.join(source, 'archify', 'SKILL.md');
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/^description:.*$/m,
      'description: steps and states: a plan'));
    const explicit = install(source, ['--skill', 'archify']);
    assert.equal(explicit.status, 1, explicit.output);
    assert.match(explicit.output, /YAML parse error/);
    assert.deepEqual(installedNames(explicit.cwd), []);
    assert.equal(fs.existsSync(path.join(explicit.cwd, 'skills-lock.json')), false);
    const unfiltered = install(source, []);
    assert.equal(unfiltered.status, 0, unfiltered.output);
    assert.match(unfiltered.output, /YAML parse error/);
    assert.deepEqual(installedNames(unfiltered.cwd), ['archify-pr']);
    const lock = JSON.parse(fs.readFileSync(path.join(unfiltered.cwd, 'skills-lock.json'), 'utf8'));
    assert.deepEqual(Object.keys(lock.skills), ['archify-pr']);
    assert.doesNotMatch(unfiltered.output, /archify-review/);
  });
  const published = path.join(tmp, 'well-known');
  stageSkillDistribution(repoRoot, published);
  const serverScript = `
import { createServer } from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
const root = process.argv[1];
const server = createServer((req, res) => {
  try {
    const relative = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
    if (relative.split('/').includes('..')) {
      res.writeHead(400);
      res.end();
      return;
    }
    const file = path.resolve(root, '.' + relative);
    if (file !== path.resolve(root) && !file.startsWith(path.resolve(root) + path.sep)) {
      res.writeHead(400);
      res.end();
      return;
    }
    const bytes = fs.readFileSync(file);
    const type = file.endsWith('.json') ? 'application/json'
      : file.endsWith('.zip') ? 'application/zip'
      : 'application/octet-stream';
    res.writeHead(200, { 'content-type': type, 'content-length': bytes.length });
    res.end(bytes);
  } catch (error) {
    res.writeHead(error && error.code === 'ENOENT' ? 404 : 500);
    res.end();
  }
});
server.listen(0, '127.0.0.1', () => {
  process.stdout.write(String(server.address().port));
});
`;
  const server = spawn(process.execPath, ['--input-type=module', '-e', serverScript, published], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(() => {
    server.kill('SIGTERM');
  });
  const origin = await new Promise((resolve, reject) => {
    const fail = (error) => reject(error);
    server.once('error', fail);
    server.stderr.on('data', (chunk) => {
      const text = String(chunk);
      if (text.trim()) reject(new Error(text));
    });
    server.stdout.once('data', (chunk) => {
      server.off('error', fail);
      resolve(`http://127.0.0.1:${String(chunk).trim()}`);
    });
  });
  await t.test('well-known: discovery lists the published core and companion Skills', () => {
    for (const flags of [['--list'], ['--list', '--full-depth']]) {
      const result = invoke(origin, flags);
      assert.equal(result.status, 0, result.output);
      assert.match(result.output, /Found 2 skills\b/);
      assert.match(result.output, /Available Skills[\s\S]*\barchify\b[\s\S]*\barchify-pr\b/);
      assert.doesNotMatch(result.output, /archify-review|archify-tuning|YAML parse error/);
      assert.deepEqual(installedNames(result.cwd), []);
    }
  });
  await t.test('well-known: --skill archify --skill archify-pr installs both published Skills', () => {
    const result = install(origin, ['--skill', 'archify', '--skill', 'archify-pr']);
    assert.equal(result.status, 0, result.output);
    assert.deepEqual(installedNames(result.cwd), ['archify', 'archify-pr']);
    const lock = JSON.parse(fs.readFileSync(path.join(result.cwd, 'skills-lock.json'), 'utf8'));
    assert.deepEqual(Object.keys(lock.skills).sort(), ['archify', 'archify-pr']);
    assertDoctor(result.cwd);
    const companion = runWrapper(result.cwd, 'archify-pr', ['doctor']);
    assert.equal(companion.status, 0, companion.stderr);
    assert.match(companion.stdout, /Archify is ready\./);
  });
  await t.test('well-known: unfiltered installs and * include both published Skills', () => {
    for (const selection of [[], ['--skill', '*']]) {
      const result = install(origin, selection);
      assert.equal(result.status, 0, result.output);
      assert.deepEqual(installedNames(result.cwd), ['archify', 'archify-pr']);
    }
  });
  await t.test('well-known: --skill archify still installs only the core Skill', () => {
    const result = install(origin, ['--skill', 'archify']);
    assert.equal(result.status, 0, result.output);
    assert.deepEqual(installedNames(result.cwd), ['archify']);
    assertDoctor(result.cwd);
  });
});
