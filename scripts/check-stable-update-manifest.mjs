#!/usr/bin/env node

import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { compareSemver, validateStableUpdateManifest } from '../archify/scripts/update-contract.mjs';

const scriptRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function argument(name, fallback = null) {
  const index = process.argv.indexOf(name);
  return index === -1 ? fallback : process.argv[index + 1] || null;
}

const repoRoot = path.resolve(argument('--root', scriptRoot));
const archivePath = argument('--archive');
const tag = argument('--tag', process.env.GITHUB_REF_NAME || null);
const sourceRef = argument('--source-ref', 'HEAD');
const failures = [];

function fail(message) {
  failures.push(message);
}

function readJson(relativePath) {
  try {
    return JSON.parse(fs.readFileSync(path.join(repoRoot, relativePath), 'utf8'));
  } catch {
    fail(`${relativePath} is missing or invalid JSON.`);
    return {};
  }
}

if (!archivePath) fail('--archive is required.');
const version = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(tag || '')
  ?.slice(1, 4).join('.') ?? null;
if (!version) fail(`--tag must be a stable vMAJOR.MINOR.PATCH tag; found ${JSON.stringify(tag)}.`);
if (sourceRef !== 'HEAD' && sourceRef !== tag) {
  fail(`--source-ref must be HEAD or the exact release tag ${JSON.stringify(tag)}; found ${JSON.stringify(sourceRef)}.`);
}

const packageJson = readJson('archify/package.json');
const manifest = readJson('docs/skill-updates/archify/stable.json');
if (version && sourceRef === 'HEAD' && packageJson?.version !== version) {
  fail(`archify/package.json ${packageJson?.version || '(missing)'} does not match ${tag}.`);
}

if (version) {
  try {
    const validated = validateStableUpdateManifest(manifest);
    if (validated.version !== version || validated.source.ref !== tag) {
      fail(`stable update manifest identity does not match ${tag}.`);
    }
  } catch {
    fail(`stable update manifest identity does not match ${tag}.`);
  }
}

const tagRef = `refs/tags/${tag}`;
function git(...args) {
  return execFileSync('git', ['-C', repoRoot, ...args], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

let taggerTime = null;
if (version) {
  try {
    const objectType = git('cat-file', '-t', tagRef);
    if (objectType !== 'tag') {
      fail(`${tag} must be an annotated tag; found Git object type ${objectType || '(missing)'}.`);
    } else {
      const epochSource = git('for-each-ref', '--format=%(taggerdate:unix)', tagRef);
      if (!/^\d+$/.test(epochSource)) throw new Error('tagger time is missing');
      const epochSeconds = Number(epochSource);
      if (!Number.isSafeInteger(epochSeconds)) throw new Error('tagger time is out of range');
      taggerTime = new Date(epochSeconds * 1_000).toISOString().replace('.000Z', 'Z');
    }
  } catch {
    fail(`could not resolve annotated tag metadata for ${tag}.`);
  }
}
if (taggerTime && manifest?.publishedAt !== taggerTime) {
  fail(`stable update manifest publishedAt ${manifest?.publishedAt || '(missing)'} does not match annotated tagger time ${taggerTime}.`);
}

let treeSha = null;
try {
  treeSha = git('rev-parse', `${sourceRef === 'HEAD' ? 'HEAD' : tagRef}:archify`);
  if (sourceRef === 'HEAD' && git('rev-parse', `${tagRef}:archify`) !== treeSha) {
    fail(`HEAD:archify does not match ${tag}:archify.`);
  }
} catch {
  fail(`could not resolve the release Skill tree at ${sourceRef}.`);
}
if (treeSha && manifest?.source?.treeSha !== treeSha) {
  fail(`stable update manifest treeSha ${manifest?.source?.treeSha || '(missing)'} does not match ${sourceRef}:archify ${treeSha}.`);
}

let archiveBytes;
let archiveSha = null;
if (archivePath) {
  try {
    archiveBytes = fs.readFileSync(path.resolve(archivePath));
    archiveSha = crypto.createHash('sha256').update(archiveBytes).digest('hex');
  } catch {
    fail(`release archive is missing or unreadable: ${archivePath}.`);
  }
}
if (archiveSha && manifest?.artifact?.sha256 !== archiveSha) {
  fail(`stable update manifest archive sha256 ${manifest?.artifact?.sha256 || '(missing)'} does not match ${archiveSha}.`);
}

// Select the contract by version. A missing object or builder is never a
// signal to fall back to a different release protocol.
function verifyPublishedArchive() {
  const entry = git('ls-tree', tagRef, '--', 'archify.zip');
  if (compareSemver(version, '3.3.5') <= 0) {
    if (!/^100(644|755) blob /.test(entry)) throw new Error(`${tag} must track archify.zip`);
    const tagged = execFileSync('git', ['-C', repoRoot, 'cat-file', 'blob', `${tagRef}:archify.zip`], {
      maxBuffer: archiveBytes.length + 1,
    });
    if (!tagged.equals(archiveBytes)) throw new Error(`Release asset differs from ${tag}:archify.zip`);
    if (version === '2.15.0') return; // Bootstrap release predates the deterministic builder.
  } else if (entry) {
    throw new Error(`${tag} must not track archify.zip`);
  }

  for (const file of ['build-zip.sh', 'stage-clean-skill.mjs', 'write-deterministic-zip.mjs']) {
    if (!git('ls-tree', tagRef, '--', `scripts/${file}`)) {
      throw new Error(`${tag} is missing the deterministic archive builder: ${file}`);
    }
  }
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-release-check-'));
  const checkout = path.join(scratch, 'source');
  const rebuilt = path.join(scratch, 'rebuilt.zip');
  try {
    git('worktree', 'add', '--detach', checkout, tagRef);
    try {
      execFileSync('bash', ['scripts/build-zip.sh', rebuilt], { cwd: checkout, stdio: 'pipe' });
      if (!archiveBytes.equals(fs.readFileSync(rebuilt))) {
        throw new Error(`Release asset differs from the deterministic build of ${tag}`);
      }
    } finally {
      git('worktree', 'remove', '--force', checkout);
    }
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

if (!failures.length) {
  try {
    verifyPublishedArchive();
  } catch (error) {
    fail(error.message);
  }
}

if (failures.length > 0) {
  for (const message of failures) console.error(`stable update manifest: ${message}`);
  process.exit(1);
}

console.log(`stable update manifest ok: ${tag} tree ${treeSha} archive ${archiveSha}`);
