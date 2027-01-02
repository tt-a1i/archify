#!/usr/bin/env node

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnCliSync } from './resolve-cli.mjs';

import { validatePortablePathSet } from '../../../archify/renderers/shared/portable-path.mjs';
import { stageCleanSkill } from '../../../scripts/stage-clean-skill.mjs';
import { adapterCommit, manifest, release, releaseSnapshot, stageAdapter } from './release-source.mjs';

function decodeGitOutput(value) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(value);
  } catch {
    throw new Error('tracked companion Skill paths must be valid UTF-8');
  }
}

function stageCompanionSkill({ repoRoot, prefix, destination, required = [] }) {
  const listed = spawnCliSync('git', ['ls-files', '--stage', '-z', '--', prefix], {
    cwd: repoRoot,
    encoding: 'buffer',
  });
  if (listed.error || listed.status !== 0) {
    throw new Error(`unable to enumerate tracked ${prefix} files: ${listed.stderr?.toString('utf8').trim() || listed.error?.message}`);
  }
  const expectedPrefix = `${prefix}/`;
  const entries = decodeGitOutput(listed.stdout).split('\0').filter(Boolean).map((record) => {
    const separator = record.indexOf('\t');
    const metadata = separator === -1 ? [] : record.slice(0, separator).split(' ');
    const logical = separator === -1 ? '' : record.slice(separator + 1);
    // path-contract-allow: git-path -- git ls-files emits repository-relative POSIX paths.
    if (metadata.length !== 3 || !logical.startsWith(expectedPrefix)) {
      throw new Error(`invalid tracked ${prefix} record: ${JSON.stringify(record)}`);
    }
    const [mode, , stageIndex] = metadata;
    if (stageIndex !== '0') {
      throw new Error(`refusing to package unmerged ${prefix} entry (stage ${stageIndex}): ${logical}`);
    }
    if (mode === '120000') {
      throw new Error(`refusing to package tracked ${prefix} symlink: ${logical}`);
    }
    if (!['100644', '100755'].includes(mode)) {
      throw new Error(`unsupported tracked ${prefix} mode ${mode}: ${logical}`);
    }
    return { mode, logical, inside: logical.slice(expectedPrefix.length) };
  });
  const tracked = new Set(entries.map((entry) => entry.inside));
  for (const name of required) {
    if (!tracked.has(name)) {
      throw new Error(`required ${prefix} input is missing: ${expectedPrefix}${name}`);
    }
  }
  validatePortablePathSet(entries.map((entry) => entry.inside), { profile: 'archive' });
  const noFollow = process.platform === 'win32' ? 0 : (fs.constants.O_NOFOLLOW ?? 0);
  const snapshots = entries.map((entry) => {
    const segments = entry.logical.split('/');
    let current = repoRoot;
    for (const [index, segment] of segments.entries()) {
      current = path.join(current, segment);
      const stat = fs.lstatSync(current);
      const isLeaf = index === segments.length - 1;
      if (stat.isSymbolicLink()) {
        throw new Error(`refusing to package ${prefix} symlink: ${entry.logical}`);
      }
      if (!isLeaf && !stat.isDirectory()) {
        throw new Error(`${prefix} path has a non-directory ancestor: ${entry.logical}`);
      }
      if (isLeaf && !stat.isFile()) {
        throw new Error(`${prefix} input is not a regular file: ${entry.logical}`);
      }
    }
    const fd = fs.openSync(current, fs.constants.O_RDONLY | noFollow);
    try {
      const stat = fs.fstatSync(fd);
      if (!stat.isFile()) {
        throw new Error(`${prefix} input is not a regular file: ${entry.logical}`);
      }
      return { ...entry, content: fs.readFileSync(fd) };
    } finally {
      fs.closeSync(fd);
    }
  });
  fs.mkdirSync(destination, { recursive: true, mode: 0o755 });
  for (const entry of snapshots) {
    const target = path.join(destination, ...entry.inside.split('/'));
    fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o755 });
    const mode = entry.mode === '100755' ? 0o755 : 0o644;
    fs.writeFileSync(target, entry.content, { mode });
    fs.chmodSync(target, mode);
  }
}

function argValue(flag) {
  const index = process.argv.indexOf(flag);
  return index === -1 ? undefined : process.argv[index + 1];
}

const json = process.argv.includes('--json');
const out = argValue('--out');
const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-dsh-pack-'));
const snapshot = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-dsh-source-'));

try {
  stageAdapter(stage);
  releaseSnapshot(snapshot);
  stageCleanSkill({ repoRoot: snapshot, destination: path.join(stage, 'skills', 'archify') });
  stageCompanionSkill({
    repoRoot: snapshot,
    prefix: 'archify-pr',
    destination: path.join(stage, 'skills', 'archify-pr'),
    required: ['SKILL.md', 'bin/archify-pr.mjs', 'LICENSE', 'references/pr-workflow.md'],
  });


  const packed = spawnCliSync('npm', ['pack', '--json', '--ignore-scripts', '--pack-destination', stage], {
    cwd: stage,
    encoding: 'utf8',
  });
  if (packed.status !== 0) {
    throw new Error(`npm pack failed: ${packed.stderr || packed.stdout || packed.error?.message}`);
  }
  const produced = fs.readdirSync(stage).find((name) => name.endsWith('.tgz'));
  if (!produced) {
    throw new Error(`npm pack produced no tarball\n${packed.stdout}\n${packed.stderr}`);
  }
  let packMeta = {};
  try {
    const jsonStart = Math.min(
      ...['{', '['].map((token) => {
        const index = packed.stdout.indexOf(token);
        return index === -1 ? Number.POSITIVE_INFINITY : index;
      }),
    );
    const parsed = JSON.parse(packed.stdout.slice(jsonStart));
    if (Array.isArray(parsed)) {
      packMeta = parsed[0] || {};
    } else if (parsed?.name) {
      packMeta = parsed;
    } else {
      packMeta = Object.values(parsed || {}).find((entry) => entry?.name === '@tt-a1i/archify-dsh') || {};
    }
  } catch {
    packMeta = {};
  }
  if (!Array.isArray(packMeta.files)) {
    throw new Error(`npm pack metadata did not include a file list\n${packed.stdout}`);
  }
  const files = packMeta.files.map((file) => ({ path: file.path }));
  const packagedPaths = new Set(files.map(({ path: filePath }) => filePath.replace(/^package\//, '')));
  for (const required of ['package.json', 'release.json', 'cordis.patch.yml', 'icon.svg', 'README.md', 'CHANGELOG.md', 'LICENSE', 'lib/index.js', 'skills/archify/SKILL.md', 'skills/archify-pr/SKILL.md', 'skills/archify-pr/bin/archify-pr.mjs']) {
    if (!packagedPaths.has(required)) throw new Error(`DSH tarball is missing required file: ${required}`);
  }
  const destination = path.resolve(out || path.join(process.cwd(), produced));
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.copyFileSync(path.join(stage, produced), destination);
  const result = {
    name: packMeta.name || '@tt-a1i/archify-dsh',
    version: packMeta.version || manifest.version,
    adapterCommit,
    sourceCommit: release.sourceCommit,
    skillVersion: release.skillVersion,
    filename: path.basename(destination),
    destination,
    files,
  };
  if (json) process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  else process.stdout.write(`${destination}\n`);
} finally {
  fs.rmSync(stage, { recursive: true, force: true });
  fs.rmSync(snapshot, { recursive: true, force: true });
}
