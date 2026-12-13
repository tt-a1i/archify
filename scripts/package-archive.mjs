import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stageCleanSkill } from './stage-clean-skill.mjs';

// Distribution acceptance requires an explicit candidate. Never substitute
// an ignored local archive or rebuild a missing override.
export function resolvePackageArchive(configured = process.env.ARCHIFY_PACKAGE_ARCHIVE) {
  const value = configured?.trim();
  if (!value) throw new Error('Provide --archive or ARCHIFY_PACKAGE_ARCHIVE');
  const archive = path.resolve(value);
  const entry = fs.statSync(archive, { throwIfNoEntry: false });
  if (!entry) {
    throw new Error(`Package archive does not exist: ${archive}`);
  }
  if (!entry.isFile()) {
    throw new Error(`Package archive is not a file: ${archive}`);
  }
  return archive;
}

// Content and installation tests use the same tracked files, Git modes and
// writer on all runtimes. Only build-zip.sh certifies canonical release bytes.
export function buildTestArchive(repoRoot, archive, env = process.env) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-test-stage-'));
  try {
    const destination = path.join(scratch, 'archify');
    const modeManifest = path.join(scratch, 'modes.json');
    stageCleanSkill({ repoRoot, destination, modeManifest });
    execFileSync(process.execPath, [path.join(repoRoot, 'scripts/write-deterministic-zip.mjs'),
      destination, archive, '--mode-manifest', modeManifest], { env, stdio: 'pipe' });
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

export function packageArchiveForTest(t, repoRoot, configured = process.env.ARCHIFY_PACKAGE_ARCHIVE) {
  if (configured?.trim()) return resolvePackageArchive(configured);
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-test-package-'));
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }));
  const archive = path.join(scratch, 'archify.zip');
  buildTestArchive(repoRoot, archive);
  return archive;
}
