#!/usr/bin/env node

import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NODE_COLLECTIONS } from '../archify/renderers/shared/node-collections.mjs';
import { RELATIONSHIP_COLLECTIONS } from '../archify/renderers/shared/diagram-semantics.mjs';
import { CASES } from '../website/src/data/gallery-presentation.mjs';
import { validateCase } from './case-evidence.mjs';
import { renderPreparedArchitecture } from '../archify/renderers/architecture/render-architecture.mjs';
import { withRendererContext } from '../archify/renderers/shared/renderer-context.mjs';
import { runCli } from '../archify/bin/cli/dispatch.mjs';
import { canInlineStage, checkerPath } from '../archify/renderers/shared/artifact-stages.mjs';
import { containedBy, sameEntry } from '../archify/renderers/shared/path-semantics.mjs';
import { PUBLISHED_CASES } from '../website/src/data/published-cases.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const skillRoot = path.join(repoRoot, 'archify');

export const renderedCases = PUBLISHED_CASES.filter(entry => entry.render);

async function render(type, input, output, snapshot) {
  if (fs.existsSync(output)) throw new Error(`Duplicate public URL: ${output}`);
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    !/^ARCHIFY_/i.test(key) || key === 'ARCHIFY_CLI_SUBPROCESS'));
  if (snapshot) {
    const diagram = validateCase(fs.readFileSync(input), snapshot);
    const html = await withRendererContext({ env, stderr: process.stderr, cwd: () => repoRoot },
      () => renderPreparedArchitecture(diagram, snapshot.evidence, repoRoot));
    fs.writeFileSync(output, html, { flag: 'wx' });
  } else {
    const result = await runCli(['render', type, input, output], { capture: true, cwd: repoRoot, env });
    if (result.status !== 0) throw new Error(`${input}: ${result.stderr || result.stdout}`);
  }
  const bytes = fs.readFileSync(output);
  const validation = canInlineStage(checkerPath, env)
    ? (await import('../archify/scripts/check-render-output.mjs')).checkRenderOutputHtml(bytes.toString('utf8'), { file: output })
    : JSON.parse(execFileSync(process.execPath, [checkerPath, output], { env, encoding: 'utf8' }));
  if (!validation.ok) throw new Error(`${output}: ${JSON.stringify(validation.checks)}`);
  return { bytes, validation };
}

function assertDestination(root) {
  if (containedBy(path.join(repoRoot, 'docs'), path.resolve(root)).status !== 'different') {
    throw new Error('Use a fresh output directory outside docs');
  }
}

function assertNoSymlinkSegments(base, segments, message) {
  let current = base;
  for (const segment of segments) {
    current = path.join(current, segment);
    if (fs.lstatSync(current).isSymbolicLink()) throw new Error(message);
  }
}

export async function buildCases(root, repo = repoRoot, entries = renderedCases, { tracked } = {}) {
  assertDestination(root);
  let trackedFiles = tracked;
  for (const { input, artifact, render: type } of entries) {
    for (const file of [input, artifact]) {
      if (!/^cases\/(?:[\w-]+\/)*[\w-][\w.-]+$/.test(file)) throw new Error(`Invalid case path: ${file}`);
    }
    const source = path.join(root, input);
    const output = path.join(root, artifact);
    if (path.posix.dirname(input) !== path.posix.dirname(artifact)) {
      throw new Error(`Expected a staged input beside its output without symlinks: ${input}`);
    }
    assertNoSymlinkSegments(root, input.split('/'), `Expected a staged input beside its output without symlinks: ${input}`);
    let snapshot;
    if (type === 'architecture') {
      const file = 'docs/' + input.replace(/\.json$/, '.evidence.json');
      if (trackedFiles === undefined) {
        trackedFiles = new Set(execFileSync('git', ['ls-files', '-z', '--', 'docs/cases/'],
          { cwd: repo, encoding: 'utf8' }).split('\0'));
      }
      if (trackedFiles !== null && !trackedFiles.has(file)) {
        throw new Error(`Expected tracked case evidence: ${file}`);
      }
      assertNoSymlinkSegments(repo, file.split('/'), `Refusing case evidence symlink: ${file}`);
      snapshot = JSON.parse(fs.readFileSync(path.join(repo, file)));
      if (!snapshot) throw new Error(`Missing evidence: ${file}`);
    }
    await render(type, source, output, snapshot);
  }
}

function digest(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

export async function buildGallery(outputRoot) {
  assertDestination(outputRoot);
  fs.mkdirSync(outputRoot, { recursive: true });
  const gallery = path.join(outputRoot, 'gallery');
  const tracked = new Set(execFileSync('git', ['ls-files', '-z', '--', 'archify/examples/'],
    { cwd: repoRoot, encoding: 'utf8' }).split('\0'));
  const artifactsRoot = path.join(gallery, 'artifacts');
  const sourcesRoot = path.join(gallery, 'sources');
  const packageJson = JSON.parse(fs.readFileSync(path.join(skillRoot, 'package.json'), 'utf8'));
  fs.mkdirSync(gallery);
  fs.mkdirSync(artifactsRoot);
  fs.mkdirSync(sourcesRoot);

  const entries = [];
  for (const item of CASES) {
    if (![item.input, item.output].every(name => /^[\w.-]+$/.test(name) && !name.startsWith('.'))) throw new Error('Invalid gallery filename');
    const inputPath = path.join(skillRoot, 'examples', item.input);
    if (!tracked.has(`archify/examples/${item.input}`)) {
      throw new Error(`Expected a tracked gallery example without symlinks: ${item.input}`);
    }
    assertNoSymlinkSegments(repoRoot, ['archify', 'examples', item.input], `Expected a tracked gallery example without symlinks: ${item.input}`);
    const sourceBuffer = fs.readFileSync(inputPath);
    const source = JSON.parse(sourceBuffer.toString('utf8'));
    const artifactPath = path.join(artifactsRoot, item.output);
    const sourcePath = path.join(sourcesRoot, item.input);

    fs.writeFileSync(sourcePath, sourceBuffer, { flag: 'wx' });
    const { bytes: artifactBuffer, validation } = await render(item.type, sourcePath, artifactPath);
    const nodeKey = NODE_COLLECTIONS[item.type];
    const edgeKey = RELATIONSHIP_COLLECTIONS[item.type];
    entries.push({
      id: item.id,
      type: item.type,
      title: source.meta.title,
      subtitle: source.meta.subtitle || '',
      input: `gallery/sources/${item.input}`,
      artifact: `gallery/artifacts/${item.output}`,
      focus: item.focus,
      schemaVersion: source.schema_version,
      visualPreset: source.meta.visual_preset || 'classic',
      animation: artifactBuffer.toString('utf8').match(/<svg\b[^>]*\bdata-animation="([^"]+)"/)?.[1] || 'static',
      engineeringProfile: source.meta.engineering_profile || null,
      nodeCount: Array.isArray(source[nodeKey]) ? source[nodeKey].length : 0,
      edgeCount: ['tree', 'waterfall'].includes(item.type)
        ? (Array.isArray(source[nodeKey]) ? source[nodeKey].filter((node) => node.parent).length : 0)
        : edgeKey && Array.isArray(source[edgeKey]) ? source[edgeKey].length : 0,
      artifactBytes: artifactBuffer.byteLength,
      artifactSha256: digest(artifactBuffer),
      sourceBytes: sourceBuffer.byteLength,
      sourceSha256: digest(sourceBuffer),
      checks: validation.checks.map((check) => ({ name: check.name, ok: check.ok })),
      composition: validation.composition,
    });
  }

  const manifest = {
    schemaVersion: 1,
    generator: 'scripts/build-gallery.mjs',
    archifyVersion: packageJson.version,
    entryCount: entries.length,
    checkCount: entries.reduce((sum, entry) => sum + entry.checks.length, 0),
    entries,
  };

  const manifestJson = JSON.stringify(manifest, null, 2);
  const manifestPath = path.join(outputRoot, 'gallery', 'manifest.json');
  fs.writeFileSync(manifestPath, `${manifestJson}\n`);

  return manifest;
}

if (process.argv[1] && sameEntry(process.argv[1], fileURLToPath(import.meta.url)).status === 'match') {
  if (process.argv[2] === '--case') {
    const [, , , target, dest] = process.argv;
    const entry = new Map(renderedCases.map(item => [item.artifact, item])).get(target);
    if (!entry || !dest) throw new Error(`Usage: build-gallery.mjs --case <artifact> <outputRoot>`);
    await buildCases(path.resolve(dest), repoRoot, [entry]);
  } else {
    const parent = path.join(repoRoot, 'out');
    if (!process.argv[2]) fs.mkdirSync(parent, { recursive: true });
    const output = process.argv[2] ? path.resolve(process.argv[2]) : fs.mkdtempSync(path.join(parent, 'site-'));
    const manifest = await buildGallery(output);
    console.log(`gallery ${manifest.entryCount} artifacts / ${manifest.checkCount} checks`);
    console.log(path.join(output, 'gallery/manifest.json'));
  }
}
