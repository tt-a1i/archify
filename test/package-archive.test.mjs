import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolvePackageArchive } from '../scripts/package-archive.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function consumerEnvironment(archive) {
  const { NODE_TEST_CONTEXT, ...env } = process.env;
  return { ...env, ARCHIFY_PACKAGE_ARCHIVE: archive };
}

function runConsumer(relative, archive, pattern) {
  return spawnSync(process.execPath, ['--test', '--test-reporter=tap', `--test-name-pattern=${pattern}`, relative], {
    cwd: repoRoot,
    encoding: 'utf8',
    env: consumerEnvironment(archive),
    timeout: 30_000,
  });
}

test('package archive resolution preserves the default and trims explicit paths', (t) => {
  const { ARCHIFY_PACKAGE_ARCHIVE } = process.env;
  delete process.env.ARCHIFY_PACKAGE_ARCHIVE;
  t.after(() => {
    if (ARCHIFY_PACKAGE_ARCHIVE !== undefined) process.env.ARCHIFY_PACKAGE_ARCHIVE = ARCHIFY_PACKAGE_ARCHIVE;
  });
  const committed = path.join(repoRoot, 'archify.zip');
  assert.equal(resolvePackageArchive(repoRoot), committed);
  assert.equal(resolvePackageArchive(repoRoot, ''), committed);
  assert.equal(resolvePackageArchive(repoRoot, '   '), committed);
  assert.equal(resolvePackageArchive(repoRoot, `  ${path.relative(process.cwd(), committed)}  `), committed);
});

test('package archive resolution rejects a missing override without falling back', () => {
  const missing = path.join(os.tmpdir(), `missing-archify-${process.pid}.zip`);
  assert.throws(() => resolvePackageArchive(repoRoot, missing), (error) => (
    error.message === `Package archive does not exist: ${missing}`
  ));
});

test('package archive resolution rejects a directory without falling back', () => {
  assert.throws(() => resolvePackageArchive(repoRoot, repoRoot), (error) => (
    error.message === `Package archive is not a file: ${repoRoot}`
  ));
});

test('installation and Cursor consumers accept a temporary candidate copy', (t) => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-candidate-consumers-'));
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }));
  const archive = path.join(scratch, 'candidate.zip');
  fs.copyFileSync(path.join(repoRoot, 'archify.zip'), archive);
  for (const [file, pattern] of [
    ['test/skill-installation.test.mjs', 'distributed ZIP carries'],
    ['test/cursor-onboarding.test.mjs', 'zero-dependency archive works'],
  ]) {
    const result = runConsumer(file, archive, pattern);
    assert.ifError(result.error);
    assert.equal(result.status, 0, `${file}\n${result.stdout}\n${result.stderr}`);
    assert.match(result.stdout, new RegExp(`^ok \\d+ - [^\\n]*${pattern}`, 'm'));
    assert.match(result.stdout, /# pass 1\b/);
  }
});

test('archive consumers fail closed on a missing override', () => {
  const missing = path.join(os.tmpdir(), `missing-archify-${process.pid}.zip`);
  for (const [file, pattern] of [
    ['test/skill-installation.test.mjs', 'distributed ZIP carries'],
    ['test/cursor-onboarding.test.mjs', 'zero-dependency archive works'],
    ['website/test/skill-distribution.test.mjs', 'discovery archives preserve'],
  ]) {
    const result = runConsumer(file, missing, pattern);
    assert.ifError(result.error);
    assert.equal(result.status, 1, file);
    const output = `${result.stdout}\n${result.stderr}`;
    assert.match(output, /Package archive does not exist:/);
    // Node's TAP YAML reporter escapes Windows backslashes inside quoted strings.
    assert.ok(
      output.includes(missing) || output.includes(missing.replaceAll('\\', '\\\\')),
      `${file} did not report missing override path ${missing}\n${output}`,
    );
  }
});
