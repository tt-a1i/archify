import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const integrationRoot = path.resolve(here, '..');
const repoRoot = path.resolve(integrationRoot, '..', '..');
const packScript = path.join(integrationRoot, 'scripts', 'pack.mjs');
const release = JSON.parse(fs.readFileSync(path.join(integrationRoot, 'release.json'), 'utf8'));
const DSH_RELEASE_REF = release.sourceCommit;

const FORBIDDEN = [
  '/test/',
  'package-lock.json',
  '/node_modules/',
  '.hive',
  '.workbuddy',
  'probe-skills',
  'generate-brand-marks.mjs',
  'generate-validators.mjs',
  'distribution-acceptance',
];

function packTarball() {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-dsh-tarball-'));
  const out = path.join(scratch, 'tt-a1i-archify-dsh-1.3.0.tgz');
  const result = spawnSync(process.execPath, [packScript, '--out', out, '--json'], {
    cwd: repoRoot,
    encoding: 'utf8',
  });
  return { scratch, out, result };
}

test('pack command emits a real npm tarball with the expected identity and file list', () => {
  const { scratch, out, result } = packTarball();
  try {
    assert.equal(result.status, 0, result.stderr || result.stdout);
    const receipt = JSON.parse(result.stdout);
    assert.equal(receipt.name, '@tt-a1i/archify-dsh');
    assert.equal(receipt.version, '1.3.0');
    assert.equal(fs.existsSync(out), true);
    const files = receipt.files.map((file) => file.path.replace(/^package\//, ''));
    for (const required of [
      'package.json',
      'cordis.patch.yml',
      'icon.svg',
      'lib/index.js',
      'README.md',
      'CHANGELOG.md',
      'LICENSE',
      'skills/archify/SKILL.md',
      'skills/archify/bin/archify.mjs',
      'skills/archify/LICENSE',
      'skills/archify/LICENSE-MIT',
      'skills/archify/NOTICE',
      'skills/archify/THIRD_PARTY_NOTICES.md',
      'skills/archify-pr/LICENSE',
      'skills/archify-pr/SKILL.md',
      'skills/archify-pr/bin/archify-pr.mjs',
      'skills/archify-pr/references/pr-workflow.md',
      'release.json',
    ]) {
      assert.ok(files.includes(required), `tarball missing ${required}`);
    }
    const skillEntries = files
      .filter((file) => file === 'skills/archify/SKILL.md' || file.endsWith('/SKILL.md'))
      .sort();
    assert.deepEqual(skillEntries, ['skills/archify-pr/SKILL.md', 'skills/archify/SKILL.md']);
    for (const notifierFile of [
      'skills/archify/skill-release.json',
      'skills/archify/scripts/check-update.mjs',
      'skills/archify/scripts/update-contract.mjs',
    ]) {
      assert.equal(files.includes(notifierFile), true, `DSH 1.3.0 must contain ${notifierFile}`);
    }
    for (const file of files) {
      for (const forbidden of FORBIDDEN) {
        assert.equal(file.includes(forbidden), false, `tarball contains forbidden ${file}`);
      }
    }
    assert.equal(files.some((file) => file.startsWith('test/')), false);
    const packedRoot = path.join(scratch, 'packed-icon');
    fs.mkdirSync(packedRoot);
    const tar = spawnSync('tar', ['-xzf', path.basename(out), '-C', packedRoot], {
      cwd: path.dirname(out),
      encoding: 'utf8',
    });
    assert.equal(tar.status, 0, tar.stderr);
    const packedIconPath = path.join(packedRoot, 'package', 'icon.svg');
    const sourceIcon = fs.readFileSync(path.join(integrationRoot, 'icon.svg'));
    assert.equal(fs.lstatSync(packedIconPath).isFile(), true, 'packed icon.svg must be a regular file');
    assert.ok(sourceIcon.length <= 256 * 1024, 'packed icon.svg must be <= 256 KiB (#2208)');
    assert.deepEqual(fs.readFileSync(packedIconPath), sourceIcon, 'packed icon.svg must match committed icon.svg');
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
});

test('packed Skill payload remains byte-identical to the declared immutable source commit', () => {
  const { scratch, out, result } = packTarball();
  try {
    assert.equal(result.status, 0, result.stderr || result.stdout);
    const receipt = JSON.parse(result.stdout);
    const packedRoot = path.join(scratch, 'packed');
    fs.mkdirSync(packedRoot);
    const tar = spawnSync('tar', ['-xzf', path.basename(out), '-C', packedRoot], {
      cwd: path.dirname(out),
      encoding: 'utf8',
    });
    assert.equal(tar.status, 0, tar.stderr);
    const skillRoot = path.join(packedRoot, 'package', 'skills', 'archify');
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(packedRoot, 'package', 'release.json'), 'utf8')), release);
    const cleanedManifests = new Set([
      'skills/archify/package.json',
      'skills/archify/modules/code-analysis/package.json',
    ]);
    const skillFiles = receipt.files
      .map((file) => file.path.replace(/^package\//, ''))
      .filter((file) => file.startsWith('skills/archify/'))
      .filter((file) => !cleanedManifests.has(file));
    for (const packagedPath of skillFiles) {
      const relative = packagedPath.slice('skills/archify/'.length);
      const tagged = spawnSync('git', [
        'show',
        `${DSH_RELEASE_REF}:archify/${relative}`,
      ], {
        cwd: repoRoot,
        encoding: null,
        maxBuffer: 64 * 1024 * 1024,
      });
      assert.equal(tagged.status, 0, tagged.stderr?.toString('utf8'));
      assert.deepEqual(
        fs.readFileSync(path.join(skillRoot, ...relative.split('/'))),
        tagged.stdout,
        `${packagedPath} differs from ${DSH_RELEASE_REF}`,
      );
    }
    const skillPackage = JSON.parse(fs.readFileSync(path.join(skillRoot, 'package.json'), 'utf8'));
    assert.equal(skillPackage.version, release.skillVersion);
    const sourceManifest = spawnSync('git', ['show', `${DSH_RELEASE_REF}:archify/package.json`], {
      cwd: repoRoot,
      encoding: 'utf8',
    });
    assert.equal(sourceManifest.status, 0, sourceManifest.stderr);
    const cleanManifest = JSON.parse(sourceManifest.stdout);
    delete cleanManifest.scripts;
    delete cleanManifest.devDependencies;
    assert.deepEqual(skillPackage, cleanManifest, 'only development metadata is stripped from the source manifest');
    for (const field of ['scripts', 'dependencies', 'devDependencies', 'optionalDependencies',
      'peerDependencies', 'bundledDependencies', 'bundleDependencies']) {
      assert.equal(Object.hasOwn(skillPackage, field), false, `packaged Skill must not declare ${field}`);
    }
    const analysisManifestPath = path.join(skillRoot, 'modules', 'code-analysis', 'package.json');
    if (fs.existsSync(analysisManifestPath)) {
      const analysisPackage = JSON.parse(fs.readFileSync(analysisManifestPath, 'utf8'));
      const sourceAnalysisManifest = spawnSync('git', ['show', `${DSH_RELEASE_REF}:archify/modules/code-analysis/package.json`], {
        cwd: repoRoot,
        encoding: 'utf8',
      });
      assert.equal(sourceAnalysisManifest.status, 0, sourceAnalysisManifest.stderr);
      const cleanAnalysisManifest = JSON.parse(sourceAnalysisManifest.stdout);
      delete cleanAnalysisManifest.scripts;
      delete cleanAnalysisManifest.devDependencies;
      assert.deepEqual(analysisPackage, cleanAnalysisManifest, 'only development metadata is stripped from the Code Analysis manifest');
      assert.equal(analysisPackage.license, 'MIT');
      for (const field of ['scripts', 'devDependencies']) {
        assert.equal(Object.hasOwn(analysisPackage, field), false, `packaged Code Analysis manifest must not declare ${field}`);
      }
    }
    const skillRelease = JSON.parse(fs.readFileSync(path.join(skillRoot, 'skill-release.json'), 'utf8'));
    assert.equal(skillRelease.version, release.skillVersion);
    assert.equal(skillRelease.channel, 'stable');
    assert.match(fs.readFileSync(path.join(skillRoot, 'SKILL.md'), 'utf8'), /## Update awareness/);

    const prSkillRoot = path.join(packedRoot, 'package', 'skills', 'archify-pr');
    const sourcePrList = spawnSync('git', ['ls-tree', '-r', '--name-only', DSH_RELEASE_REF, 'archify-pr'], {
      cwd: repoRoot,
      encoding: 'utf8',
    });
    assert.equal(sourcePrList.status, 0, sourcePrList.stderr);
    const expectedPrFiles = sourcePrList.stdout.trim().split('\n').filter(Boolean)
      .map((entry) => entry.slice('archify-pr/'.length))
      .sort();
    const packedPrFiles = receipt.files
      .map((file) => file.path.replace(/^package\//, ''))
      .filter((file) => file.startsWith('skills/archify-pr/'))
      .map((file) => file.slice('skills/archify-pr/'.length))
      .sort();
    assert.deepEqual(packedPrFiles, expectedPrFiles, 'skills/archify-pr/ must match release.sourceCommit:archify-pr/ with zero extra files');
    for (const relative of expectedPrFiles) {
      const tagged = spawnSync('git', [
        'show',
        `${DSH_RELEASE_REF}:archify-pr/${relative}`,
      ], {
        cwd: repoRoot,
        encoding: null,
        maxBuffer: 16 * 1024 * 1024,
      });
      assert.equal(tagged.status, 0, tagged.stderr?.toString('utf8'));
      const packedPath = path.join(prSkillRoot, ...relative.split('/'));
      assert.equal(fs.lstatSync(packedPath).isFile(), true, `skills/archify-pr/${relative} must be a regular file`);
      assert.deepEqual(
        fs.readFileSync(packedPath),
        tagged.stdout,
        `skills/archify-pr/${relative} differs from ${DSH_RELEASE_REF}`,
      );
    }
    assert.match(fs.readFileSync(path.join(prSkillRoot, 'LICENSE'), 'utf8'), /Apache License\s+Version 2\.0/);
    const prCliPath = path.join(prSkillRoot, 'bin', 'archify-pr.mjs');
    if (process.platform !== 'win32') {
      assert.ok((fs.statSync(prCliPath).mode & 0o111) !== 0, 'skills/archify-pr/bin/archify-pr.mjs must remain executable');
    }

    // Verify sibling resolution with an isolated non-empty HOME and unset ARCHIFY_BIN.
    const isolatedHome = path.join(scratch, 'isolated-home');
    fs.mkdirSync(isolatedHome);
    const guide = spawnSync(process.execPath, [prCliPath, '--review-guide'], {
      cwd: isolatedHome,
      encoding: 'utf8',
      env: {
        ...process.env,
        HOME: isolatedHome,
        USERPROFILE: isolatedHome,
        ARCHIFY_BIN: '',
      },
    });
    assert.equal(guide.status, 0, guide.stderr || guide.stdout);
    assert.equal(
      fs.realpathSync(guide.stdout.trim()),
      fs.realpathSync(path.join(skillRoot, 'references', 'pr-review.md')),
      'archify-pr must resolve sibling skills/archify/references/pr-review.md without host HOME',
    );
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
});
