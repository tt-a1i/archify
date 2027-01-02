#!/usr/bin/env node

import fs from 'node:fs';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { containedBy, sameEntry } from '../../../archify/renderers/shared/path-semantics.mjs';
import { spawnCli, spawnCliSync } from './resolve-cli.mjs';
import { runWithTransientNetworkRetry } from './transient-retry.mjs';
import { adapterCommit, manifest, release, releaseSnapshot } from './release-source.mjs';
import { resolvePackageArchive } from '../../../scripts/package-archive.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const integrationRoot = path.resolve(here, '..');
const repoRoot = path.resolve(integrationRoot, '..', '..');
const PACKAGE_NAME = manifest.name;
const PACKAGE_VERSION = manifest.version;
const DSH_RELEASE_REF = release.sourceCommit;
const DSH_PACKAGE_NAME = '@deepseek-ai/dsh';
const DSH_SPEC = `${DSH_PACKAGE_NAME}@${release.dshVersion}`;
const PROFILE = 'archify-dsh-acceptance';
const PREVIOUS_RELEASES = Object.freeze([{
  version: '0.1.0',
  skillVersion: '2.14.0',
  includeDefaultRoots: false,
  integrity: 'sha512-D8fDqV6DV/vo80Gj/3rgidd+hwBbhTVncaVoD5Uhh+DbgYlEoQQOmBVbhU5HW33wE5OqJP/2HkTRPJ0hf7W0tA==',
}, {
  version: '1.0.0',
  skillVersion: '3.0.1',
  includeDefaultRoots: false,
  integrity: 'sha512-ae5L+SyZngy3EzYnWHHfccAYJCZh5e9MTkEBh7mrwTMfpwpFtkIhiOg2vI5xnluCS8CSb+Ne1hi1kOWRQQtGBQ==',
}, {
  version: '1.1.0',
  skillVersion: '3.2.0',
  includeDefaultRoots: true,
  integrity: 'sha512-UgC/xWfN9lh+ns0unXd5/+o5k9NdWGjar2stGtp4nPGdDw7eP1oiLqcLJusQhaaQKCqRyBvAn+HdKSsyR0zPWw==',
}, {
  version: '1.2.0',
  skillVersion: '3.3.0',
  includeDefaultRoots: true,
  integrity: 'sha512-zsS5PQjyx89OVMO/m9PexrmW/0sUxxscG16OrSpDYJ3prfWTYDc+NXj1cGqPn9JTK/LHaEmzIjWRFLpxuwT+ew==',
}]);
const DSH_RUNTIME_INSTALL_TIMEOUT = process.platform === 'win32' ? 600_000 : 300_000;
const PLUGIN_MUTATION_TIMEOUT = 180_000;

const receipt = {
  ok: false,
  adapter: { name: PACKAGE_NAME, version: PACKAGE_VERSION, commit: adapterCommit },
  dsh: { spec: DSH_SPEC },
  node: process.version,
  platform: process.platform,
  zipContainerNote: 'Canonical Linux CI verifies ZIP container bytes; cross-platform DSH acceptance verifies extracted package content.',
  stages: [],
};

function fail(stage, message, extra = {}) {
  receipt.stages.push({ name: stage, ok: false, error: message, ...extra });
  receipt.ok = false;
  process.stdout.write(`${JSON.stringify(receipt, null, 2)}\n`);
  process.exit(1);
}

function pass(stage, extra = {}) {
  receipt.stages.push({ name: stage, ok: true, ...extra });
}

function run(command, args, options = {}) {
  return spawnCliSync(command, args, {
    encoding: 'utf8',
    ...options,
    env: { ...process.env, ...options.env },
  });
}

function requireStatus(stage, result, extra = {}) {
  if (result.error || result.status !== 0) {
    fail(stage, [
      result.error?.message,
      `${extra.command || 'command'} exited ${result.status}`,
      result.stdout,
      result.stderr,
    ].filter(Boolean).join('\n'), extra);
  }
}

function listRelativeFiles(root) {
  const files = [];
  function walkDir(dir, prefix) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const relative = path.posix.join(prefix, entry.name);
      if (entry.isDirectory()) walkDir(path.join(dir, entry.name), relative);
      else files.push(relative);
    }
  }
  walkDir(root, '');
  return files.sort();
}

function parseDump(yaml) {
  const layers = [];
  const rows = [];
  let layer = { name: 'root', rows: [] };
  let current = null;
  for (const line of yaml.split('\n')) {
    const header = line.match(/^# ==\s+(.+)$/);
    if (header) {
      layer = { name: header[1].trim(), rows: [] };
      layers.push(layer);
      current = null;
      continue;
    }
    const id = line.match(/^- id:\s+(\S+)/);
    if (id) {
      current = { id: id[1].replace(/['"]/g, ''), name: '', config: {} };
      rows.push(current);
      layer.rows.push(current);
      continue;
    }
    if (!current) continue;
    const name = line.match(/^\s+name:\s+(.+)$/);
    if (name) current.name = name[1].replace(/^['"]|['"]$/g, '');
    const provider = line.match(/^\s+providerName:\s+(\S+)/);
    if (provider) current.config.providerName = provider[1];
    const includeDefault = line.match(/^\s+includeDefaultRoots:\s+(\S+)/);
    if (includeDefault) current.config.includeDefaultRoots = includeDefault[1] === 'true';
  }
  return { layers, rows };
}

function waitForProbe(child, file, timeoutMs) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const started = Date.now();
    const finish = (error) => {
      if (settled) return;
      settled = true;
      clearInterval(timer);
      if (error) reject(error);
      else resolve();
    };
    const timer = setInterval(() => {
      if (fs.existsSync(file)) {
        finish();
        return;
      }
      if (Date.now() - started > timeoutMs) finish(new Error('skill probe timed out'));
    }, 250);
    child.once('error', (error) => {
      if (fs.existsSync(file)) finish();
      else finish(error);
    });
    child.once('exit', (code, signal) => {
      if (fs.existsSync(file)) finish();
      else finish(new Error(`dsh boot exited ${code} signal ${signal} before writing the skill probe`));
    });
  });
}

let archivePath;
try {
  const { values } = parseArgs({ options: { archive: { type: 'string', multiple: true } } });
  if (values.archive && (values.archive.length !== 1 || !values.archive[0].trim())) {
    throw new Error('--archive requires exactly one non-empty ZIP path');
  }
  archivePath = resolvePackageArchive(values.archive?.[0]);
} catch (error) {
  fail('zero-regression', error.message);
}

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-dsh-acceptance-'));
const tarball = path.join(scratch, `tt-a1i-archify-dsh-${PACKAGE_VERSION}.tgz`);
const dshHome = path.join(scratch, 'dsh-home');
const agentsHome = path.join(scratch, 'agents-home');
const dshRuntime = path.join(scratch, 'dsh-runtime');
const workspace = path.join(scratch, 'workspace');
fs.mkdirSync(dshHome);
fs.mkdirSync(agentsHome);
fs.mkdirSync(dshRuntime);
fs.mkdirSync(workspace);
// Anchor host project-root discovery even if the temporary directory has a Git ancestor.
fs.mkdirSync(path.join(workspace, '.git'));

// Distinct names and bodies make discovery-only and wrong-root successes fail.
// All homes and the project are disposable; never use the caller's live Skills.
const defaultSkills = [
  ['personal-dsh-probe', path.join(dshHome, 'skills')],
  ['personal-agents-probe', path.join(agentsHome, 'skills')],
  ['project-dsh-probe', path.join(workspace, '.dsh', 'skills')],
  ['project-agents-probe', path.join(workspace, '.agents', 'skills')],
].map(([name, root]) => {
  const directory = path.join(root, name);
  const content = `Acceptance fixture body for ${name}.`;
  fs.mkdirSync(directory, { recursive: true });
  const file = path.join(directory, 'SKILL.md');
  fs.writeFileSync(file, `---\nname: ${name}\ndescription: Disposable default-root fixture\n---\n\n${content}\n`);
  return { name, file, contentSha256: createHash('sha256').update(content).digest('hex') };
});
const candidateSkills = ['archify', 'archify-pr', ...defaultSkills.map(({ name }) => name)];

function cleanup() {
  fs.rmSync(scratch, { recursive: true, force: true });
}
process.on('exit', cleanup);
process.on('SIGINT', () => process.exit(130));
process.on('SIGTERM', () => process.exit(143));

const pack = run(process.execPath, [
  path.join(integrationRoot, 'scripts', 'pack.mjs'),
  '--out', tarball,
  '--json',
], { cwd: repoRoot });
requireStatus('pack', pack, { command: 'pack.mjs' });
let packReceipt;
try {
  packReceipt = JSON.parse(pack.stdout);
} catch (error) {
  fail('pack', `pack did not emit JSON: ${error.message}\n${pack.stdout}`);
}
if (packReceipt.name !== PACKAGE_NAME || packReceipt.version !== PACKAGE_VERSION
  || packReceipt.adapterCommit !== adapterCommit || packReceipt.sourceCommit !== release.sourceCommit
  || !fs.existsSync(tarball)) {
  fail('pack', 'pack receipt identity mismatch', { packReceipt, tarball });
}
pass('pack', {
  filename: packReceipt.filename,
  fileCount: packReceipt.files?.length,
  sha256: createHash('sha256').update(fs.readFileSync(tarball)).digest('hex'),
  sourceCommit: release.sourceCommit,
  skillVersion: release.skillVersion,
});

const inspectRoot = path.join(scratch, 'tarball');
fs.mkdirSync(inspectRoot);
requireStatus('tarball-inspect', run('tar', ['-xzf', path.basename(tarball), '-C', inspectRoot], {
  cwd: path.dirname(tarball),
}));
const packedPkg = JSON.parse(fs.readFileSync(path.join(inspectRoot, 'package', 'package.json'), 'utf8'));
const packedFiles = listRelativeFiles(path.join(inspectRoot, 'package'));
const forbidden = packedFiles.filter((file) => (
  // path-contract-allow: portable-logical-path -- npm tar entries use normalized slash-separated names.
  file.startsWith('test/')
  || [
    'node_modules/',
    'package-lock.json',
    '.hive',
    '.workbuddy',
    'probe-skills',
    'generate-brand-marks.mjs',
    'generate-validators.mjs',
  // path-contract-allow: portable-logical-path -- Each fragment is matched inside an npm tar entry name.
  ].some((fragment) => file.includes(fragment))
));
if (packedPkg.name !== PACKAGE_NAME || packedPkg.version !== PACKAGE_VERSION || forbidden.length > 0) {
  fail('tarball-inspect', 'packed identity or exclusions failed', { forbidden, packedPkg });
}
for (const requiredSkillFile of [
  'skills/archify/SKILL.md',
  'skills/archify-pr/LICENSE',
  'skills/archify-pr/SKILL.md',
  'skills/archify-pr/bin/archify-pr.mjs',
  'skills/archify-pr/references/pr-workflow.md',
]) {
  if (!packedFiles.includes(requiredSkillFile)) {
    fail('tarball-inspect', `packed tarball is missing required Skill file: ${requiredSkillFile}`);
  }
}
pass('tarball-inspect', { fileCount: packedFiles.length });

const dshEnv = {
  ...process.env,
  DSH_HOME: dshHome,
  DSH_AGENTS_HOME: agentsHome,
  DSH_TELEMETRY_DISABLED: '1',
  npm_config_update_notifier: 'false',
};

// Install the pinned host separately from plugin mutation so package-manager
// failures remain distinguishable from `dsh plugin add`. pnpm handles DSH's
// large dependency graph without npm's long silent resolution, while the
// explicit build allowlist keeps lifecycle execution fail-closed.
const runtimeInstallOutcome = runWithTransientNetworkRetry((attempt) => {
  fs.rmSync(dshRuntime, { recursive: true, force: true });
  fs.mkdirSync(dshRuntime);
  if (attempt > 1) {
    process.stderr.write(`Retrying transient DSH runtime install (attempt ${attempt}/2)\n`);
  }
  return run('pnpm', [
    '--dir', dshRuntime,
    'add',
    '--save-exact',
    '--reporter=append-only',
    '--use-stderr',
    '--allow-build=@deepseek-ai/dsh-subprocess-local',
    '--allow-build=@google/genai',
    '--allow-build=koffi',
    '--allow-build=node-pty',
    '--allow-build=protobufjs',
    DSH_SPEC,
  ], {
    cwd: scratch,
    env: dshEnv,
    // Stream npm lifecycle diagnostics without polluting the JSON-only receipt
    // written to this process's stdout.
    stdio: ['ignore', 2, 2],
    timeout: DSH_RUNTIME_INSTALL_TIMEOUT,
  });
});
const runtimeInstall = runtimeInstallOutcome.result;
requireStatus('dsh-runtime-install', runtimeInstall, {
  command: `pnpm add ${DSH_SPEC}`,
  attempts: runtimeInstallOutcome.attempts,
});
const dshPackageRoot = path.join(dshRuntime, 'node_modules', '@deepseek-ai', 'dsh');
const dshManifest = JSON.parse(fs.readFileSync(path.join(dshPackageRoot, 'package.json'), 'utf8'));
const dshBin = path.join(dshPackageRoot, 'lib', 'bin.js');
if (dshManifest.name !== DSH_PACKAGE_NAME || dshManifest.version !== release.dshVersion
  || !fs.existsSync(dshBin)) {
  fail('dsh-runtime-install', 'installed DSH runtime identity mismatch', {
    name: dshManifest.name,
    version: dshManifest.version,
    expectedVersion: release.dshVersion,
    binExists: fs.existsSync(dshBin),
  });
}
pass('dsh-runtime-install', {
  version: dshManifest.version,
  attempts: runtimeInstallOutcome.attempts,
});

function dsh(args, options = {}) {
  return run(process.execPath, [dshBin, ...args], {
    cwd: options.cwd || workspace,
    env: dshEnv,
    timeout: options.timeout ?? 120_000,
  });
}

const install = dsh(['plugin', '--profile', PROFILE, 'add', tarball], { timeout: PLUGIN_MUTATION_TIMEOUT });
requireStatus('plugin-install', install, { command: `dsh plugin --profile ${PROFILE} add <tarball>` });
pass('plugin-install', { profile: PROFILE });

const profileDir = path.join(dshHome, 'profiles', PROFILE);
const profileManifest = JSON.parse(fs.readFileSync(path.join(profileDir, 'package.json'), 'utf8'));
const bundles = profileManifest.dsh?.profile?.bundles || [];
const deps = profileManifest.dependencies || {};
if (!bundles.includes(PACKAGE_NAME) || !deps[PACKAGE_NAME]) {
  fail('profile-identity', 'installed profile does not name the real package identity', { bundles, deps });
}
if (String(deps[PACKAGE_NAME]).includes('link:') || String(deps[PACKAGE_NAME]).includes(integrationRoot)) {
  fail('profile-identity', 'profile was installed from a source checkout or link instead of the tarball', { deps });
}
pass('profile-identity', { bundles, dependency: deps[PACKAGE_NAME] });

const dump = dsh(['--profile', PROFILE, '--dump-config']);
requireStatus('compose', dump, { command: 'dsh --dump-config' });
const composed = parseDump(dump.stdout);
const archifyLayer = composed.layers.find((layer) => layer.name === PACKAGE_NAME);
const originalFilesystem = composed.rows.find((row) => row.id === 'skill-filesystem');
const archifyProvider = composed.rows.find((row) => row.id === 'archify-skill-filesystem');
const extraProviders = composed.rows.filter((row) => row.config.providerName === 'archify-plugin');
if (!dump.stdout.includes(`# == ${PACKAGE_NAME}`) || !archifyLayer) {
  fail('compose', 'composed dump does not include the Archify bundle layer', { layers: composed.layers.map((layer) => layer.name) });
}
if (!originalFilesystem || originalFilesystem.config.providerName === 'archify-plugin') {
  fail('compose', 'original DSH skill-filesystem row was replaced', { originalFilesystem });
}
if (!archifyProvider || extraProviders.length !== 1 || archifyLayer.rows.length !== 1) {
  fail('compose', 'composed config did not insert exactly one Archify Skill provider', {
    extra: extraProviders.map((row) => row.id),
    layerRows: archifyLayer.rows.map((row) => row.id),
  });
}
if (archifyProvider.config.includeDefaultRoots !== true || archifyProvider.config.providerName !== 'archify-plugin') {
  fail('compose', 'Archify provider does not preserve default Skill roots', { archifyProvider });
}
pass('compose', {
  extraIds: archifyLayer.rows.map((row) => row.id),
  providerName: 'archify-plugin',
  includeDefaultRoots: true,
});

const probePatch = path.join(scratch, 'probe.patch.yml');
const probeModule = path.join(integrationRoot, 'test', 'probe-skills.mjs');
fs.writeFileSync(probePatch, `- insert:
    - id: archify-dsh-skill-probe
      name: ${JSON.stringify(pathToFileURL(probeModule).href)}
      inject: [skills]
`);
const isolatedProbePatch = path.join(scratch, 'isolated-probe.patch.yml');
// Reproduce #906 without relying on why Desktop made its base provider inactive.
fs.writeFileSync(isolatedProbePatch, `- id: skill-filesystem
  disabled: true
${fs.readFileSync(probePatch, 'utf8')}`);
async function probeProfile(profile, stage, { isolated = false, expectedNames = candidateSkills } = {}) {
  const probeOut = path.join(scratch, `${stage}-probe.json`);
  const child = spawnCli(process.execPath, [dshBin, '--profile', profile, '--patch', isolated ? isolatedProbePatch : probePatch], {
    cwd: workspace,
    env: {
      ...dshEnv,
      ARCHIFY_DSH_PROBE_OUT: probeOut,
      // Query the fixture project explicitly, independently of the host process cwd.
      ARCHIFY_DSH_PROBE_CWD: workspace,
      ARCHIFY_DSH_PROBE_SKILLS: JSON.stringify(expectedNames),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => { stdout += chunk; });
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  try {
    await waitForProbe(child, probeOut, 90_000);
  } catch (error) {
    child.kill('SIGTERM');
    fail(stage, error.message, { stdout, stderr });
  } finally {
    child.kill('SIGTERM');
  }
  return { probe: JSON.parse(fs.readFileSync(probeOut, 'utf8')), stdout, stderr };
}

function verifyDefaultSkills(stage, probe, { isolated = false } = {}) {
  for (const fixture of defaultSkills) {
    const hits = probe.skills.filter((skill) => skill.name === fixture.name);
    const definition = probe.definitions[fixture.name];
    if (hits.length !== 1 || !definition || definition.contentSha256 !== fixture.contentSha256
      || !definition.path || sameEntry(fixture.file, definition.path).status !== 'match'
      || (isolated && (hits[0].provider !== 'archify-plugin' || definition.provider !== 'archify-plugin'))) {
      fail(stage, 'personal/project Skill was not uniquely discovered and loaded from its original root', {
        skill: fixture.name, hits, definition, isolated,
      });
    }
  }
  pass(stage, { skills: defaultSkills.map(({ name }) => name), baseProviderDisabled: isolated });
}

async function verifyIsolatedRoots(profile, stage, includeDefaultRoots, bundledSkills = ['archify']) {
  const { probe } = await probeProfile(profile, stage, {
    isolated: true,
    expectedNames: includeDefaultRoots
      ? [...bundledSkills, ...defaultSkills.map(({ name }) => name)]
      : bundledSkills,
  });
  for (const name of bundledSkills) {
    if (!probe.definitions[name]?.contentLength || probe.definitions[name].provider !== 'archify-plugin') {
      fail(stage, `isolated provider did not load ${name}`, { skill: name, probe });
    }
  }
  if (!bundledSkills.includes('archify-pr') && probe.skills.some((skill) => skill.name === 'archify-pr')) {
    fail(stage, 'older baseline unexpectedly exposed archify-pr', { probe });
  }
  if (includeDefaultRoots) {
    verifyDefaultSkills(stage, probe, { isolated: true });
  } else {
    if (defaultSkills.some(({ name }) => probe.skills.some((skill) => skill.name === name))) {
      fail(stage, 'published isolated baseline unexpectedly exposed default roots', { probe });
    }
    pass(stage, { baseProviderDisabled: true, defaultRootsVisible: false, bundledSkills });
  }
}

const { probe: probeReceipt, stdout: probeStdout, stderr: probeStderr } = await probeProfile(PROFILE, 'skill-discovery');
verifyDefaultSkills('default-skill-roots', probeReceipt);
await verifyIsolatedRoots(PROFILE, 'isolated-default-skill-roots', true, ['archify', 'archify-pr']);
for (const skillName of ['archify', 'archify-pr']) {
  const hits = (probeReceipt.skills || []).filter((skill) => skill.name === skillName);
  if (hits.length !== 1 || hits[0].provider !== 'archify-plugin') {
    fail('skill-discovery', `public Skill registry did not discover ${skillName} only from archify-plugin`, {
      skill: skillName,
      probeReceipt,
      stdout: probeStdout,
      stderr: probeStderr,
    });
  }
}
pass('skill-discovery', { provider: 'archify-plugin', skills: ['archify', 'archify-pr'] });

for (const skillName of ['archify', 'archify-pr']) {
  if (!probeReceipt.definitions[skillName]?.contentLength || probeReceipt.definitions[skillName].provider !== 'archify-plugin') {
    fail('skill-load', `full Skill definition was not loaded for ${skillName}`, {
      skill: skillName,
      definition: probeReceipt.definitions[skillName],
    });
  }
}
pass('skill-load', {
  archifyContentLength: probeReceipt.definitions.archify.contentLength,
  archifyPrContentLength: probeReceipt.definitions['archify-pr'].contentLength,
});

const resourcePath = probeReceipt.definitions.archify.resourceBase?.path || probeReceipt.definitions.archify.path;
const prResourcePath = probeReceipt.definitions['archify-pr'].resourceBase?.path || probeReceipt.definitions['archify-pr'].path;
const installedPackage = path.join(profileDir, 'node_modules', '@tt-a1i', 'archify-dsh');
let resourceReal;
let prResourceReal;
let packageReal;
try {
  resourceReal = fs.realpathSync(resourcePath);
  prResourceReal = fs.realpathSync(prResourcePath);
  packageReal = fs.realpathSync(installedPackage);
} catch (error) {
  fail('resource-base', `cannot realpath installed Skill root: ${error.message}`, { resourcePath, prResourcePath, installedPackage });
}
const resourceContainment = containedBy(packageReal, resourceReal);
const prResourceContainment = containedBy(packageReal, prResourceReal);
const expectedResourceRoots = [
  path.join(packageReal, 'skills'),
  path.join(packageReal, 'skills', 'archify'),
];
const expectedPrResourceRoots = [
  path.join(packageReal, 'skills'),
  path.join(packageReal, 'skills', 'archify-pr'),
];
const expectedResource = expectedResourceRoots.some((candidate) => (
  fs.existsSync(candidate) && sameEntry(candidate, resourceReal).status === 'match'
));
const expectedPrResource = expectedPrResourceRoots.some((candidate) => (
  fs.existsSync(candidate) && sameEntry(candidate, prResourceReal).status === 'match'
));
if (resourceContainment.status !== 'match' || !expectedResource
  || prResourceContainment.status !== 'match' || !expectedPrResource) {
  fail('resource-base', 'Skill resource base is not inside the installed tarball package', {
    resourcePath: resourceReal,
    prResourcePath: prResourceReal,
    installedPackage: packageReal,
    relation: resourceContainment,
    prRelation: prResourceContainment,
  });
}
pass('resource-base', { resourcePath: resourceReal, prResourcePath: prResourceReal });

const skillRoot = fs.existsSync(path.join(resourceReal, 'SKILL.md'))
  ? resourceReal
  : path.join(resourceReal, 'archify');
const prSmokeHome = path.join(scratch, 'pr-smoke-home');
const prSmokeRepo = path.join(scratch, 'pr-smoke-repo');
fs.mkdirSync(prSmokeHome, { recursive: true });
fs.mkdirSync(path.join(prSmokeRepo, 'src'), { recursive: true });
requireStatus('installed-skill-smoke', run('git', ['init', '-b', 'main'], { cwd: prSmokeRepo }));
requireStatus('installed-skill-smoke', run('git', ['config', 'user.email', 'archify-dsh-acceptance@example.invalid'], { cwd: prSmokeRepo }));
requireStatus('installed-skill-smoke', run('git', ['config', 'user.name', 'Archify DSH acceptance'], { cwd: prSmokeRepo }));
fs.writeFileSync(path.join(prSmokeRepo, 'src', 'a.mjs'), 'export const value = 1;\n');
requireStatus('installed-skill-smoke', run('git', ['add', '--', 'src/a.mjs'], { cwd: prSmokeRepo }));
requireStatus('installed-skill-smoke', run('git', ['commit', '--no-gpg-sign', '-m', 'chore: initial'], { cwd: prSmokeRepo }));
requireStatus('installed-skill-smoke', run('git', ['checkout', '-b', 'feat'], { cwd: prSmokeRepo }));
fs.writeFileSync(path.join(prSmokeRepo, 'src', 'a.mjs'), 'export const value = 2;\n');
fs.writeFileSync(path.join(prSmokeRepo, 'src', 'b.mjs'), 'import { value } from "./a.mjs";\nexport const doubled = value * 2;\n');
requireStatus('installed-skill-smoke', run('git', ['add', '--', 'src/a.mjs', 'src/b.mjs'], { cwd: prSmokeRepo }));
requireStatus('installed-skill-smoke', run('git', ['commit', '--no-gpg-sign', '-m', 'feat: add doubled helper'], { cwd: prSmokeRepo }));

function verifyArchifyPrSmoke(stage, installedPkgDir) {
  const prCli = path.join(installedPkgDir, 'skills', 'archify-pr', 'bin', 'archify-pr.mjs');
  const expectedGuide = path.join(installedPkgDir, 'skills', 'archify', 'references', 'pr-review.md');
  const isolatedEnv = {
    HOME: prSmokeHome,
    USERPROFILE: prSmokeHome,
    ARCHIFY_BIN: '',
    XDG_CONFIG_HOME: path.join(prSmokeHome, '.config'),
    CODEX_HOME: path.join(prSmokeHome, '.codex'),
    CLAUDE_CONFIG_DIR: path.join(prSmokeHome, '.claude'),
    GEMINI_CLI_HOME: prSmokeHome,
  };
  const guide = run(process.execPath, [prCli, '--review-guide'], {
    cwd: prSmokeRepo,
    env: isolatedEnv,
    timeout: 60_000,
  });
  requireStatus(stage, guide, { command: 'installed archify-pr --review-guide' });
  const guideOut = guide.stdout.trim();
  if (!guideOut || sameEntry(expectedGuide, guideOut).status !== 'match') {
    fail(stage, 'archify-pr --review-guide did not resolve sibling skills/archify/references/pr-review.md', {
      guideOut,
      expectedGuide,
    });
  }
  const preflight = run(process.execPath, [
    prCli, 'pr', 'preflight',
    '--repo-root', prSmokeRepo,
    '--base', 'main',
    '--head', 'feat',
    '--json',
  ], {
    cwd: prSmokeRepo,
    env: isolatedEnv,
    timeout: 60_000,
  });
  requireStatus(stage, preflight, { command: 'installed archify-pr pr preflight --json' });
  let preflightJson;
  try {
    preflightJson = JSON.parse(preflight.stdout);
  } catch (error) {
    fail(stage, `archify-pr preflight did not emit JSON: ${error.message}\n${preflight.stdout}`);
  }
  if (preflightJson.ok !== true
    || preflightJson.command !== 'pr preflight'
    || preflightJson.baseRef !== 'main'
    || preflightJson.headRef !== 'feat'
    || !(preflightJson.stats?.filesChanged >= 2)) {
    fail(stage, 'archify-pr preflight returned unexpected receipt', { preflightJson });
  }
  return { prCli, guidePath: guideOut, filesChanged: preflightJson.stats.filesChanged };
}

// Exercise the installed CLI without writing into the package manager's store.
const installedCli = path.join(skillRoot, 'bin', 'archify.mjs');
for (const args of [['doctor'], ['demo', path.join(workspace, 'installed-smoke')]]) {
  const installedSmoke = run(process.execPath, [installedCli, ...args], {
    cwd: workspace,
    timeout: 120_000,
  });
  requireStatus('installed-skill-smoke', installedSmoke, { command: `installed archify ${args[0]}` });
}
const prSmokeReceipt = verifyArchifyPrSmoke('installed-skill-smoke', packageReal);
pass('installed-skill-smoke', {
  skillRoot,
  commands: ['doctor', 'demo', 'archify-pr --review-guide', 'archify-pr pr preflight --json'],
  archifyPr: prSmokeReceipt,
});

const sourceSnapshot = path.join(scratch, 'release-source');
releaseSnapshot(sourceSnapshot);
// The source's full package smoke rewrites bundled example HTML. pnpm may
// hard-link those files to its content store, and Archify correctly refuses
// to replace a multiply linked output. Copy the installed bytes into an owned
// scratch tree for this mutating suite; keep the actual installation intact.
const smokeRoot = path.join(scratch, 'smoke-skill');
fs.cpSync(skillRoot, smokeRoot, { recursive: true, errorOnExist: true, force: false });
const smoke = run(process.execPath, [path.join(sourceSnapshot, 'scripts', 'package-smoke.mjs'), smokeRoot], {
  cwd: sourceSnapshot,
  timeout: 120_000,
});
requireStatus('package-smoke', smoke, { command: `${DSH_RELEASE_REF} package-smoke.mjs <installed-skill-copy>` });
pass('package-smoke', {
  skillRoot,
  smokeRoot,
  source: DSH_RELEASE_REF,
  mutatingExamples: 'isolated-copy-of-installed-skill',
  output: smoke.stdout.trim(),
});


// A new bundle must not be mistaken for the effective Skill when an older
// personal/project copy has precedence. Use a real historical Skill body,
// only in disposable roots, and restart the host for each observation.
const oldSkillSource = run('git', ['show', '7158026e852f3aa6578c741e673b46d7878c92c1:archify/SKILL.md'], { cwd: repoRoot });
requireStatus('shadowing-source', oldSkillSource);
// The pinned CLI host loads the frontmatter-free, trimmed Markdown body.
// Hash that expected historical body independently of the host probe; hashing
// raw SKILL.md bytes would test frontmatter/outer whitespace instead of loading.
// A host parser change requires reviewing this exact-host contract, not weakening
// the loaded-body/path checks or copying the observed hash into the expectation.
const oldBody = oldSkillSource.stdout.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '').trim();
const personalShadow = path.join(agentsHome, 'skills', 'archify');
const projectShadow = path.join(workspace, '.agents', 'skills', 'archify');
async function verifyShadow(stage, expectedFile, expectedHash) {
  const { probe } = await probeProfile(PROFILE, stage);
  const definition = probe.definitions.archify;
  if (!definition?.path || sameEntry(expectedFile, definition.path).status !== 'match'
    || definition.contentSha256 !== expectedHash) {
    fail(stage, 'effective Archify body/path does not match the expected precedence', { definition, expectedFile });
  }
  pass(stage, { effectivePath: definition.path, contentSha256: definition.contentSha256 });
}
const oldBodyHash = createHash('sha256').update(oldBody).digest('hex');
for (const [label, root] of [['personal', personalShadow], ['project', projectShadow]]) {
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, 'SKILL.md'), oldSkillSource.stdout);
  await verifyShadow(`shadowing-${label}`, path.join(root, 'SKILL.md'), oldBodyHash);
  fs.rmSync(root, { recursive: true });
}
fs.mkdirSync(personalShadow, { recursive: true });
fs.mkdirSync(projectShadow, { recursive: true });
fs.writeFileSync(path.join(personalShadow, 'SKILL.md'), oldSkillSource.stdout);
fs.writeFileSync(path.join(projectShadow, 'SKILL.md'), oldSkillSource.stdout);
await verifyShadow('shadowing-project-over-personal', path.join(projectShadow, 'SKILL.md'), oldBodyHash);
fs.rmSync(projectShadow, { recursive: true });
fs.rmSync(personalShadow, { recursive: true });
await verifyShadow('shadowing-removal-restores-bundle', probeReceipt.definitions.archify.path,
  probeReceipt.definitions.archify.contentSha256);

const prShadowBody = 'Shadow fixture body for archify-pr precedence check.';
const prShadowSource = `---\nname: archify-pr\ndescription: Disposable shadow fixture for archify-pr\n---\n\n${prShadowBody}\n`;
const prShadowHash = createHash('sha256').update(prShadowBody).digest('hex');
if (prShadowHash === probeReceipt.definitions['archify-pr'].contentSha256) {
  fail('shadowing-archify-pr-setup', 'synthetic archify-pr shadow hash unexpectedly collided with bundled body');
}
const personalPrShadow = path.join(agentsHome, 'skills', 'archify-pr');
const projectPrShadow = path.join(workspace, '.agents', 'skills', 'archify-pr');
async function verifyPrShadow(stage, expectedFile, expectedHash) {
  const { probe } = await probeProfile(PROFILE, stage);
  const definition = probe.definitions['archify-pr'];
  if (!definition?.path || sameEntry(expectedFile, definition.path).status !== 'match'
    || definition.contentSha256 !== expectedHash) {
    fail(stage, 'effective archify-pr body/path does not match the expected precedence', { definition, expectedFile });
  }
  pass(stage, { effectivePath: definition.path, contentSha256: definition.contentSha256 });
}
for (const [label, root] of [['personal', personalPrShadow], ['project', projectPrShadow]]) {
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, 'SKILL.md'), prShadowSource);
  await verifyPrShadow(`shadowing-archify-pr-${label}`, path.join(root, 'SKILL.md'), prShadowHash);
  fs.rmSync(root, { recursive: true });
}
fs.mkdirSync(personalPrShadow, { recursive: true });
fs.mkdirSync(projectPrShadow, { recursive: true });
fs.writeFileSync(path.join(personalPrShadow, 'SKILL.md'), prShadowSource);
fs.writeFileSync(path.join(projectPrShadow, 'SKILL.md'), prShadowSource);
await verifyPrShadow('shadowing-archify-pr-project-over-personal', path.join(projectPrShadow, 'SKILL.md'), prShadowHash);
fs.rmSync(projectPrShadow, { recursive: true });
fs.rmSync(personalPrShadow, { recursive: true });
await verifyPrShadow('shadowing-archify-pr-removal-restores-bundle', probeReceipt.definitions['archify-pr'].path,
  probeReceipt.definitions['archify-pr'].contentSha256);

const remove = dsh(['plugin', '--profile', PROFILE, 'remove', PACKAGE_NAME], { timeout: PLUGIN_MUTATION_TIMEOUT });
requireStatus('uninstall', remove, { command: `dsh plugin --profile ${PROFILE} remove ${PACKAGE_NAME}` });
const removedManifest = JSON.parse(fs.readFileSync(path.join(profileDir, 'package.json'), 'utf8'));
if ((removedManifest.dsh?.profile?.bundles || []).includes(PACKAGE_NAME)
  || removedManifest.dependencies?.[PACKAGE_NAME]) {
  fail('uninstall', 'adapter dependency or bundle layer remained after plugin remove', { removedManifest });
}
pass('uninstall', { bundles: removedManifest.dsh?.profile?.bundles || [] });

const baseBootDump = dsh(['--profile', PROFILE, '--dump-config']);
requireStatus('base-profile', baseBootDump, { command: 'dsh --dump-config after uninstall' });
const leftover = parseDump(baseBootDump.stdout).rows.filter((row) => (
  row.id === 'archify-skill-filesystem' || row.config.providerName === 'archify-plugin'
));
if (leftover.length > 0) {
  fail('base-profile', 'uninstalled profile still contains the Archify provider', { leftover });
}
const { probe: afterUninstallProbe } = await probeProfile(PROFILE, 'base-profile', {
  expectedNames: defaultSkills.map(({ name }) => name),
});
const leftoverSkills = (afterUninstallProbe.skills || []).filter((skill) => (
  skill.name === 'archify' || skill.name === 'archify-pr' || skill.provider === 'archify-plugin'
));
if (leftoverSkills.length > 0) {
  fail('base-profile', 'uninstalled profile still exposes archify or archify-pr', { leftoverSkills });
}
pass('base-profile', { bundles: removedManifest.dsh?.profile?.bundles || [], remainingBundledSkills: 0 });

// Exercise an existing published installation independently of the clean
// installation above. Pin its registry bytes, not just an npm dist-tag.
for (const PREVIOUS_RELEASE of PREVIOUS_RELEASES) {
  const UPGRADE_PROFILE = `archify-dsh-upgrade-${PREVIOUS_RELEASE.version}`;
  const previousSpec = `${PACKAGE_NAME}@${PREVIOUS_RELEASE.version}`;
  const previousPack = runWithTransientNetworkRetry(() => run('npm', [
    'pack', previousSpec, '--ignore-scripts', '--json',
    '--registry=https://registry.npmjs.org', '--pack-destination', scratch,
  ], { cwd: scratch, env: dshEnv, timeout: 120_000 }));
  requireStatus(`upgrade-baseline-download-${PREVIOUS_RELEASE.version}`, previousPack.result, { command: `npm pack ${previousSpec}` });
  const previousTarball = path.join(scratch, `tt-a1i-archify-dsh-${PREVIOUS_RELEASE.version}.tgz`);
  const previousIntegrity = `sha512-${createHash('sha512').update(fs.readFileSync(previousTarball)).digest('base64')}`;
  if (previousIntegrity !== PREVIOUS_RELEASE.integrity) {
    fail(`upgrade-baseline-download-${PREVIOUS_RELEASE.version}`, 'published baseline tarball integrity mismatch', { previousIntegrity });
  }
  const previousRoot = path.join(scratch, `previous-package-${PREVIOUS_RELEASE.version}`);
  fs.mkdirSync(previousRoot);
  requireStatus(`upgrade-baseline-download-${PREVIOUS_RELEASE.version}`, run('tar', ['-xzf', previousTarball, '-C', previousRoot]));
  pass(`upgrade-baseline-download-${PREVIOUS_RELEASE.version}`, { spec: previousSpec, integrity: previousIntegrity });

  async function verifyUpgradeProfile(stage, version, skillVersion, expectedRoot, includeDefaultRoots, bundledSkills = ['archify']) {
    const root = path.join(dshHome, 'profiles', UPGRADE_PROFILE);
    const installed = path.join(root, 'node_modules', '@tt-a1i', 'archify-dsh');
    const pkg = JSON.parse(fs.readFileSync(path.join(installed, 'package.json'), 'utf8'));
    const skill = path.join(installed, 'skills', 'archify');
    const skillPkg = JSON.parse(fs.readFileSync(path.join(skill, 'package.json'), 'utf8'));
    if (pkg.name !== PACKAGE_NAME || pkg.version !== version || skillPkg.version !== skillVersion) {
      fail(stage, 'installed upgrade identity mismatch', { version: pkg.version, skillVersion: skillPkg.version });
    }
    const expectedFiles = listRelativeFiles(expectedRoot);
    if (JSON.stringify(listRelativeFiles(installed)) !== JSON.stringify(expectedFiles)
      || expectedFiles.some((file) => !fs.readFileSync(path.join(installed, file)).equals(fs.readFileSync(path.join(expectedRoot, file))))) {
      fail(stage, 'installed upgrade payload differs from the verified tarball');
    }
    const config = dsh(['--profile', UPGRADE_PROFILE, '--dump-config']);
    requireStatus(stage, config);
    const rows = parseDump(config.stdout).rows;
    const providers = rows.filter((row) => row.config.providerName === 'archify-plugin');
    if (providers.length !== 1 || providers[0].config.includeDefaultRoots !== includeDefaultRoots
      || !rows.some((row) => row.id === 'skill-filesystem' && row.config.providerName !== 'archify-plugin')) {
      fail(stage, 'upgrade duplicated the provider, replaced the base Skill provider, or has the wrong default-root policy');
    }
    const { probe } = await probeProfile(UPGRADE_PROFILE, stage, {
      expectedNames: includeDefaultRoots
        ? [...bundledSkills, ...defaultSkills.map(({ name }) => name)]
        : bundledSkills,
    });
    for (const skillName of bundledSkills) {
      const hits = (probe.skills || []).filter((entry) => entry.name === skillName);
      const resource = probe.definitions[skillName]?.resourceBase?.path || probe.definitions[skillName]?.path;
      const expectedRoots = [path.join(installed, 'skills'), path.join(installed, 'skills', skillName)];
      if (hits.length !== 1 || hits[0].provider !== 'archify-plugin'
        || !probe.definitions[skillName]?.contentLength || probe.definitions[skillName].provider !== 'archify-plugin'
        || !resource || !expectedRoots.some((entry) => sameEntry(entry, resource).status === 'match')) {
        fail(stage, `upgrade did not discover and load exactly one installed ${skillName} Skill`, { skill: skillName, probe });
      }
    }
    if (!bundledSkills.includes('archify-pr') && (probe.skills || []).some((entry) => entry.name === 'archify-pr')) {
      fail(stage, 'older upgrade baseline unexpectedly exposed archify-pr', { probe });
    }
    pass(stage, { version, skillVersion, provider: 'archify-plugin', includeDefaultRoots, bundledSkills, fileCount: expectedFiles.length });
    if (includeDefaultRoots) verifyDefaultSkills(`${stage}-default-roots`, probe);
    await verifyIsolatedRoots(UPGRADE_PROFILE, `${stage}-isolated-roots`, includeDefaultRoots, bundledSkills);
    return { installed, skill };
  }

  requireStatus(`upgrade-baseline-install-${PREVIOUS_RELEASE.version}`, dsh(['plugin', '--profile', UPGRADE_PROFILE, 'add', previousTarball], {
    timeout: PLUGIN_MUTATION_TIMEOUT,
  }));
  await verifyUpgradeProfile(`upgrade-baseline-load-${PREVIOUS_RELEASE.version}`, PREVIOUS_RELEASE.version, PREVIOUS_RELEASE.skillVersion,
    path.join(previousRoot, 'package'), PREVIOUS_RELEASE.includeDefaultRoots, ['archify']);
  requireStatus(`plugin-upgrade-${PREVIOUS_RELEASE.version}`, dsh(['plugin', '--profile', UPGRADE_PROFILE, 'add', tarball], {
    timeout: PLUGIN_MUTATION_TIMEOUT,
  }));
  const { installed: upgradedInstalled, skill: upgradedSkill } = await verifyUpgradeProfile(`plugin-upgrade-load-${PREVIOUS_RELEASE.version}`, PACKAGE_VERSION, release.skillVersion,
    path.join(inspectRoot, 'package'), true, ['archify', 'archify-pr']);
  for (const args of [['doctor'], ['demo', path.join(workspace, 'upgraded-smoke')]]) {
    requireStatus(`upgraded-skill-smoke-${PREVIOUS_RELEASE.version}`, run(process.execPath, [path.join(upgradedSkill, 'bin', 'archify.mjs'), ...args], {
      cwd: workspace,
      timeout: 120_000,
    }));
  }
  const upgradedPrSmoke = verifyArchifyPrSmoke(`upgraded-skill-smoke-${PREVIOUS_RELEASE.version}`, upgradedInstalled);
  pass(`upgraded-skill-smoke-${PREVIOUS_RELEASE.version}`, {
    from: PREVIOUS_RELEASE.version,
    to: PACKAGE_VERSION,
    commands: ['doctor', 'demo', 'archify-pr --review-guide', 'archify-pr pr preflight --json'],
    archifyPr: upgradedPrSmoke,
  });
  requireStatus(`upgrade-uninstall-${PREVIOUS_RELEASE.version}`, dsh(['plugin', '--profile', UPGRADE_PROFILE, 'remove', PACKAGE_NAME], {
    timeout: PLUGIN_MUTATION_TIMEOUT,
  }));
  const afterUpgrade = JSON.parse(fs.readFileSync(path.join(dshHome, 'profiles', UPGRADE_PROFILE, 'package.json'), 'utf8'));
  const afterUpgradeDump = dsh(['--profile', UPGRADE_PROFILE, '--dump-config']);
  requireStatus(`upgrade-uninstall-${PREVIOUS_RELEASE.version}`, afterUpgradeDump);
  const afterRows = parseDump(afterUpgradeDump.stdout).rows;
  if (afterUpgrade.dependencies?.[PACKAGE_NAME] || (afterUpgrade.dsh?.profile?.bundles || []).includes(PACKAGE_NAME)
    || afterRows.some((row) => row.id === 'archify-skill-filesystem' || row.config.providerName === 'archify-plugin')
    || !afterRows.some((row) => row.id === 'skill-filesystem')) {
    fail(`upgrade-uninstall-${PREVIOUS_RELEASE.version}`, 'upgraded plugin did not uninstall cleanly while preserving the base profile');
  }
  pass(`upgrade-uninstall-${PREVIOUS_RELEASE.version}`, { profile: UPGRADE_PROFILE, bundles: afterUpgrade.dsh?.profile?.bundles || [] });
}

const zipBlob = run('git', ['hash-object', '--no-filters', archivePath], { cwd: repoRoot });
requireStatus('zero-regression', zipBlob, { command: 'git hash-object <selected-zip>', archivePath });
const pkgBlob = run('git', ['hash-object', 'archify/package.json'], { cwd: repoRoot });
requireStatus('zero-regression', pkgBlob, { command: 'git hash-object archify/package.json', archivePath });
const skipFreshZipRebuild = process.platform === 'win32';
let unzipContentsIdentical = 'not-asserted';
let canonicalZipBytes = 'not-asserted';
if (skipFreshZipRebuild) {
  receipt.zipContainerNote = 'Windows extracts and smokes the selected ZIP; canonical rebuild and fresh-vs-selected equality are owned by Linux CI.';
  const checkedDir = path.join(scratch, 'checked');
  fs.mkdirSync(checkedDir);
  fs.copyFileSync(archivePath, path.join(checkedDir, 'selected.zip'));
  requireStatus('zero-regression', run('tar', ['-xf', 'selected.zip'], { cwd: checkedDir }));
  const currentSmoke = run(process.execPath, [
    path.join(repoRoot, 'scripts', 'package-smoke.mjs'),
    path.join(checkedDir, 'archify'),
  ], { cwd: repoRoot, timeout: 120_000 });
  requireStatus('zero-regression', currentSmoke, { command: 'current package-smoke.mjs <selected-zip-skill-root>' });
  unzipContentsIdentical = 'not-asserted-on-windows';
} else {
  const freshZip = path.join(scratch, 'fresh.zip');
  const freshDir = path.join(scratch, 'fresh');
  const checkedDir = path.join(scratch, 'checked');
  requireStatus('zero-regression', run('bash', [path.join(repoRoot, 'scripts', 'build-zip.sh'), freshZip], { cwd: repoRoot }));
  fs.mkdirSync(freshDir);
  fs.mkdirSync(checkedDir);
  requireStatus('zero-regression', run('unzip', ['-q', freshZip, '-d', freshDir]));
  requireStatus('zero-regression', run('unzip', ['-q', archivePath, '-d', checkedDir]));
  const unzipDiff = run('diff', ['-r', freshDir, checkedDir]);
  if (unzipDiff.status !== 0) {
    fail('zero-regression', 'fresh ZIP contents drifted from the selected archive', { diff: unzipDiff.stdout });
  }
  if (process.platform === 'linux') {
    if (!fs.readFileSync(freshZip).equals(fs.readFileSync(archivePath))) {
      fail('zero-regression', 'canonical Linux ZIP bytes drifted from the selected archive');
    }
    canonicalZipBytes = 'verified';
  }
  unzipContentsIdentical = true;
}
const skillsList = run('npx', ['-y', 'skills', 'add', repoRoot, '--list', '--full-depth'], { cwd: repoRoot, timeout: 120_000 });
requireStatus('zero-regression', skillsList, { command: 'npx skills add --list --full-depth' });
pass('zero-regression', {
  archivePath,
  archifyZipBlob: zipBlob.stdout.trim(),
  archifyPackageBlob: pkgBlob.stdout.trim(),
  unzipContentsIdentical,
  canonicalZipBytes,
  crossPlatformZipCheck: 'extracted-content',
  ...(skipFreshZipRebuild ? { freshZipRebuildSkipped: true, checkoutTextEolNormalized: true } : {}),
  skillsCli: skillsList.stdout.trim().slice(0, 500),
});

receipt.ok = receipt.stages.every((stage) => stage.ok);
process.stdout.write(`${JSON.stringify(receipt, null, 2)}\n`);
process.exit(receipt.ok ? 0 : 1);
