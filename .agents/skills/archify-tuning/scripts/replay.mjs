#!/usr/bin/env node
// Usage: node replay.mjs --base <archify-dir> [--head <archify-dir>] [--type <type>] [--bench <dir>] [--out <dir>] [--strip-evidence]
//
// Renders every benchmark draft with two Archify trees (each the directory
// holding bin/archify.mjs; head defaults to this repository) and reports, per
// type, how many drafts pass on each side, which flipped and which passing
// drafts changed their rendered SVG or styles. Supports both flat
// <bench>/<type>/*.json and nested cohort directories (resolving type from
// diagram_type, parent folder or filename). With --strip-evidence, strips
// repository metadata, sources and citations symmetrically into a staging copy
// for layout-only comparison and marks the receipt accordingly. Exits 1 when a
// draft that passes on base fails on head. Rendering skips finalize's browser gate.
import { spawn, execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DIAGRAM_TYPES, benchmarkDocument, tuningHome, renderedSvgFingerprint } from './lib.mjs';

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(name);
  return index === -1 ? fallback : args[index + 1];
};
const stripEvidence = args.includes('--strip-evidence');
const here = path.dirname(fileURLToPath(import.meta.url));
const baseOption = option('--base');
const base = baseOption ? path.resolve(baseOption) : null;
const head = path.resolve(option('--head', path.join(here, '../../../../archify')));
const bench = path.resolve(option('--bench', path.join(tuningHome(), 'bench')));
const out = path.resolve(option('--out', path.join(tuningHome(), 'replays', new Date().toISOString().replace(/[:.]/g, '-'))));
const onlyType = option('--type');
if (!base || !fs.existsSync(path.join(base, 'bin/archify.mjs')) || !fs.existsSync(path.join(head, 'bin/archify.mjs'))
    || (onlyType && !DIAGRAM_TYPES.includes(onlyType))) {
  console.error('Usage: node replay.mjs --base <archify-dir> [--head <archify-dir>] [--type <type>] [--bench <dir>] [--out <dir>] [--strip-evidence]');
  process.exit(2);
}

function inferType(filePath, relativeParts) {
  for (let i = relativeParts.length - 2; i >= 0; i -= 1) {
    if (DIAGRAM_TYPES.includes(relativeParts[i])) return relativeParts[i];
  }
  const stem = path.basename(filePath, '.json');
  if (DIAGRAM_TYPES.includes(stem)) return stem;
  const suffix = stem.split('.').at(-1);
  if (DIAGRAM_TYPES.includes(suffix)) return suffix;
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (typeof parsed?.diagram_type === 'string' && DIAGRAM_TYPES.includes(parsed.diagram_type)) {
      return parsed.diagram_type;
    }
  } catch { /* unreadable or non-JSON */ }
  return null;
}

function collectEntries(rootDir) {
  if (!fs.existsSync(rootDir)) return [];
  const entries = [];
  const usedNames = new Map();
  const reserveName = (type, baseName, relPosix) => {
    const key = `${type}/${baseName}`;
    if (!usedNames.has(key)) {
      usedNames.set(key, relPosix);
      return baseName;
    }
    const digest = crypto.createHash('sha256').update(relPosix).digest('hex').slice(0, 8);
    return `${baseName}--${digest}`;
  };
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!entry.name.startsWith('.')) walk(full);
        continue;
      }
      if (!entry.name.endsWith('.json') || entry.name === 'index.json') continue;
      const rel = path.relative(rootDir, full).split(path.sep);
      const isFlat = rel.length === 2 && DIAGRAM_TYPES.includes(rel[0]);
      const type = isFlat ? rel[0] : inferType(full, rel);
      if (!type || (onlyType && type !== onlyType)) continue;
      const relPosix = rel.join('/');
      let name;
      if (isFlat) {
        name = reserveName(type, entry.name.slice(0, -5), relPosix);
      } else {
        const sanitized = rel.join('__').slice(0, -5).replace(/[^a-zA-Z0-9._-]+/g, '_');
        const digest = crypto.createHash('sha256').update(relPosix).digest('hex').slice(0, 8);
        name = reserveName(type, `${sanitized}--${digest}`, relPosix);
      }
      entries.push({ type, name, file: full });
    }
  };
  walk(rootDir);
  return entries;
}

const entries = collectEntries(bench);
if (!entries.length) {
  console.error('No benchmark drafts selected; collect drafts first or choose a populated --bench/--type.');
  process.exit(2);
}

function treeIdentity(tree) {
  try {
    const git = (...command) => execFileSync('git', ['-C', tree, ...command], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    return { path: tree, revision: git('rev-parse', 'HEAD'), dirty: git('status', '--porcelain').split('\n').filter(Boolean) };
  } catch { return { path: tree, revision: null, dirty: null }; }
}
const inventory = entries.map(({ type, name, file }) => ({ type, name, sha256: crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') }));
const provenance = {
  base: treeIdentity(base), head: treeIdentity(head),
  evidenceStripped: stripEvidence,
  benchmark: { inventory, sha256: crypto.createHash('sha256').update(JSON.stringify(inventory)).digest('hex') },
};

const stagedDir = stripEvidence ? path.join(out, '.staged-inputs') : null;
const inputFor = (entry) => {
  const parsed = JSON.parse(fs.readFileSync(entry.file, 'utf8'));
  if (!stripEvidence) return { inputFile: entry.file, quality: parsed.meta?.quality_profile || 'showcase' };
  const stripped = benchmarkDocument(parsed, entry.name);
  const inputFile = path.join(stagedDir, entry.type, `${entry.name}.json`);
  fs.mkdirSync(path.dirname(inputFile), { recursive: true });
  fs.writeFileSync(inputFile, `${JSON.stringify(stripped, null, 2)}\n`);
  return { inputFile, quality: stripped.meta?.quality_profile || 'showcase' };
};

function render(tree, side, entry, prepared) {
  const output = path.join(out, side, entry.type, `${entry.name}.html`);
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.rmSync(output, { force: true });
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(tree, 'bin/archify.mjs'), 'render', entry.type, prepared.inputFile, output, '--quality', prepared.quality], { stdio: ['ignore', 'pipe', 'pipe'] });
    let log = '';
    child.stdout.on('data', (chunk) => { log += chunk; });
    child.stderr.on('data', (chunk) => { log += chunk; });
    child.on('close', (code) => {
      let ok = code === 0 && fs.existsSync(output);
      let geometry = null;
      const problems = log.split('\n').filter((line) => line.startsWith('- '));
      if (ok) {
        try { geometry = renderedSvgFingerprint(fs.readFileSync(output, 'utf8')); }
        catch (error) {
          ok = false;
          problems.push(`- [artifact/rendered-svg-invalid] ${error.message}`);
        }
      }
      resolve({
        ok,
        problems: problems.length,
        codes: [...new Set(problems.map((line) => (line.match(/^- \[([^\]]+)\]/) || [])[1] || 'other'))],
        first: ok ? '' : (problems[0] || log.trim().split('\n')[0] || '').slice(0, 160),
        geometry,
      });
    });
  });
}

const results = [];
const queue = [...entries];
await Promise.all(Array.from({ length: Math.min(4, queue.length) }, async () => {
  for (let entry = queue.shift(); entry; entry = queue.shift()) {
    const prepared = inputFor(entry);
    const [before, after] = [await render(base, 'base', entry, prepared), await render(head, 'head', entry, prepared)];
    results.push({ ...entry, base: before, head: after });
  }
}));
if (stagedDir) fs.rmSync(stagedDir, { recursive: true, force: true });
results.sort((a, b) => DIAGRAM_TYPES.indexOf(a.type) - DIAGRAM_TYPES.indexOf(b.type) || a.name.localeCompare(b.name));

const tag = (result) => (result.ok ? 'pass' : `fail(${result.problems})`);
for (const result of results) {
  const note = !result.base.ok && result.head.ok ? 'FIXED'
    : result.base.ok && !result.head.ok ? 'REGRESSED'
      : result.base.ok && result.base.geometry !== result.head.geometry ? 'changed' : '';
  result.note = note;
  console.log(`${`${result.type}/${result.name}`.padEnd(32)} base ${tag(result.base).padEnd(10)} head ${tag(result.head).padEnd(10)} ${note.padEnd(9)} ${result.head.ok ? '' : result.head.codes.join(',')}`);
}
const modeNote = stripEvidence ? 'layout-only: repository evidence stripped; browser gate not run' : 'browser gate not run';
console.log(`\nfirst-draft render pass rate by type (base -> head; ${modeNote})`);
for (const type of DIAGRAM_TYPES) {
  const own = results.filter((result) => result.type === type);
  if (!own.length) continue;
  const count = (side) => own.filter((result) => result[side].ok).length;
  console.log(`  ${type.padEnd(13)} ${count('base')}/${own.length} -> ${count('head')}/${own.length}`);
}
const regressed = results.filter((result) => result.base.ok && !result.head.ok);
console.log(`total ${results.filter((result) => result.base.ok).length}/${results.length} -> ${results.filter((result) => result.head.ok).length}/${results.length}; regressed ${regressed.length}; renders in ${out}`);
fs.writeFileSync(path.join(out, 'replay.json'), `${JSON.stringify({ schemaVersion: 1, base, head, bench, evidenceStripped: stripEvidence, provenance, results }, null, 2)}\n`);
process.exit(regressed.length ? 1 : 0);
