import fs from 'node:fs';
import path from 'node:path';
import { matcher } from './glob.mjs';
import { fail } from './diagnostics.mjs';

const ALWAYS_SKIP = new Set(['.git', 'node_modules']);

export function toPosix(p) {
  return p.split(path.sep).join('/');
}

// Package boundaries are declared by marker files the adapters do not parse
// (package.json, pyproject.toml). Their paths come from the same frozen
// inventory as the sources, so grouping never mixes two tree states;
// directories the config excludes stay excluded.
export const PACKAGE_MARKERS = ['package.json', 'pyproject.toml', '__init__.py'];
// Java and Kotlin module boundaries from Maven and Gradle build files.
export const JAVA_BUILD_MARKERS = ['pom.xml', 'build.gradle', 'build.gradle.kts'];
export const JVM_PROJECT_MARKERS = [...JAVA_BUILD_MARKERS, 'settings.gradle', 'settings.gradle.kts'];

export function packageMarkersIn(names, config, markers = PACKAGE_MARKERS) {
  const exclude = matcher(config.exclude || []);
  return names.filter(rel => markers.includes(rel.slice(rel.lastIndexOf('/') + 1))
    && !exclude(rel)
    && !rel.split('/').slice(0, -1).some((_, i, parts) => exclude(`${parts.slice(0, i + 1).join('/')}/`)))
    .sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
}

export function listFiles(root, config) {
  return collectFiles(root, config).map(entry => entry.rel);
}

// The default includes are the union of the adapters that can detect sources
// without user configuration. C/C++ requires an explicit compilation database.
// The optional offer needs one candidate name, not a source snapshot. Cap the
// work even when there is no match and leave uncertain repositories unoffered.
export function hasDefaultAnalysisSources(root) {
  try {
    const config = JSON.parse(fs.readFileSync(new URL('../../config/defaults.json', import.meta.url), 'utf8'));
    const include = matcher(config.include);
    const exclude = matcher(config.exclude);
    let remaining = 8192;
    root = fs.realpathSync(root);
    const pending = [''];
    while (pending.length && remaining > 0) {
      const directory = pending.pop();
      const absolute = path.join(root, directory);
      if (fs.realpathSync(absolute) !== absolute) continue;
      const entries = fs.opendirSync(absolute);
      try {
        while (remaining > 0) {
          const entry = entries.readSync();
          if (!entry) break;
          remaining -= 1;
          if (ALWAYS_SKIP.has(entry.name)) continue;
          const rel = directory ? `${directory}/${entry.name}` : entry.name;
          if (entry.isDirectory() && !exclude(`${rel}/`)) pending.push(rel);
          if (entry.isFile() && include(rel) && !exclude(rel)) return true;
        }
      } finally {
        entries.closeSync();
      }
    }
  } catch {
    return false;
  }
  return false;
}

// Capture bytes through a checked descriptor, then give adapters immutable
// input. They must never reopen the enumerated names to obtain source text.
export function snapshotFiles(root, config, accept = () => true) {
  return captureEntries(collectFiles(root, config).filter(entry => accept(entry.rel)));
}

// One enumeration yields both the captured sources and the package markers,
// so a marker created or removed after it cannot regroup the captured bytes.
export function snapshotSources(root, config, accept = () => true, markers = PACKAGE_MARKERS) {
  const include = matcher(config.include);
  const entries = collectFiles(root, { ...config, include: [...(config.include || []), ...markers.map(name => `**/${name}`)] });
  const contents = captureEntries(entries.filter(entry => include(entry.rel) && accept(entry.rel)));
  return { contents, packageMarkers: packageMarkersIn(entries.map(entry => entry.rel), config, markers) };
}

// Resolution needs a frozen inventory even for files excluded from analysis.
// Capture content only for selected sources and configuration/metadata inputs.
export function snapshotTree(root, accept) {
  const entries = collectFiles(root, { include: ['**/*'], exclude: [] });
  const selected = entries.filter(entry => accept(entry.rel));
  const contents = captureEntries(selected);
  for (const entry of selected) validatePath(entry);
  const byName = new Map(entries.map(entry => [entry.rel, entry]));
  return {
    contents, names: [...byName.keys()],
    assertFileUnchanged(name) { if (byName.has(name)) validatePath(byName.get(name)); },
  };
}

function captureEntries(entries) {
  return new Map(entries.map(entry => {
    let fd;
    try {
      validatePath(entry);
      fd = fs.openSync(entry.abs, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0));
      const before = fs.fstatSync(fd, { bigint: true });
      if (!before.isFile() || !sameState(before, entry.metadata)) changed(entry.rel);
      validatePath(entry);
      const bytes = fs.readFileSync(fd);
      if (!sameState(before, fs.fstatSync(fd, { bigint: true }))) changed(entry.rel);
      validatePath(entry);
      return [entry.rel, bytes];
    } catch (error) {
      if (error.diagnostics) throw error;
      changed(entry.rel);
    } finally {
      if (fd !== undefined) fs.closeSync(fd);
    }
  }));
}

function sameState(a, b) {
  return a.dev === b.dev && a.ino === b.ino && a.mode === b.mode
    && a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;
}

function changed(rel) {
  fail('extract/source-changed', 'A source path changed or escaped the analyzed root during extraction.', {
    subject: { file: rel }, supportedFixes: ['stop concurrent source changes and retry analysis'],
  });
}

function validatePath(entry) {
  try {
    for (const item of entry.chain) {
      const current = fs.lstatSync(item.abs, { bigint: true });
      if (current.isSymbolicLink() || !sameState(current, item.metadata)) changed(entry.rel);
    }
    const relative = path.relative(entry.root, fs.realpathSync(entry.abs));
    if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) changed(entry.rel);
  } catch (error) {
    if (error.diagnostics) throw error;
    changed(entry.rel);
  }
}

function collectFiles(root, config) {
  root = fs.realpathSync(root);
  const include = matcher(config.include);
  const exclude = matcher(config.exclude);
  const out = [];
  const rootEntry = { abs: root, metadata: fs.lstatSync(root, { bigint: true }) };
  (function walk(dir, chain) {
    const parent = { root, abs: dir, chain, rel: toPosix(path.relative(root, dir)) };
    validatePath(parent);
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    // Check the directory around enumeration and traversal. Source capture
    // independently revalidates each selected path around the descriptor read.
    validatePath(parent);
    for (const entry of entries) {
      if (ALWAYS_SKIP.has(entry.name)) continue;
      const abs = path.join(dir, entry.name);
      const rel = toPosix(path.relative(root, abs));
      if (!entry.isDirectory() && !entry.isFile()) continue;
      let metadata;
      try {
        metadata = fs.lstatSync(abs, { bigint: true });
      } catch (error) {
        // A swapped parent can make the next child disappear before the final check.
        validatePath(parent);
        throw error;
      }
      if (metadata.isSymbolicLink() || entry.isDirectory() !== metadata.isDirectory() || entry.isFile() !== metadata.isFile()) changed(rel);
      const next = [...chain, { abs, metadata }];
      if (entry.isDirectory()) { if (!exclude(`${rel}/`)) walk(abs, next); continue; }
      if (!entry.isFile()) continue;
      if (include(rel) && !exclude(rel)) out.push({ rel, root, abs, metadata, chain: next });
    }
    validatePath(parent);
  })(root, [rootEntry]);
  return out.sort((a, b) => a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0);
}

// Precedence: test > generated > source. A generated file that lives under a
// test directory is test infrastructure, not product code.
export function classifyRole(rel, roles) {
  if (matcher(roles.test)(rel)) return 'test';
  if (matcher(roles.generated)(rel)) return 'generated';
  return 'source';
}

export function lineCount(content) {
  if (!content.length) return 0;
  const lines = content.split(/\r\n|\n|\r/);
  return lines.length - (/(?:\r\n|\n|\r)$/.test(content) ? 1 : 0);
}

// Type names a file that did not parse appears to declare, as `package.Name`,
// or as `Name` when its package line is missing or unreadable.
// Such a file is missing from the source index, but a type it declares still
// outranks an on-demand import in its package, so the name must stay unresolved.
// Text matching is enough: a false match only leaves a reference unresolved.
export const mayDeclare = (unparsed, packageName, name) => unparsed.has(name) || unparsed.has(`${packageName}.${name}`);

export function unparsedTypeNames(files, parseErrors) {
  const failed = new Set(parseErrors.map(error => error.path)), names = new Set();
  for (const { path, sourceText } of files) if (failed.has(path)) {
    // Comments may separate any two tokens; text in quotes declares nothing.
    const text = sourceText.replace(/"""[\s\S]*?"""|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\/\*[\s\S]*?\*\/|\/\/.*/g, ' ');
    const pkg = /^\s*package\s+([\p{L}\p{N}_$`]+(?:\s*\.\s*[\p{L}\p{N}_$`]+)*)\s*(?:;|$)(?!\s*\.)/mu.exec(text)?.[1].replace(/[\s`]/g, '');
    for (const [, name] of text.matchAll(/\b(?:class|interface|enum|record|object|typealias)\s+`?([\p{L}\p{N}_$]+)/gu)) {
      names.add(pkg ? `${pkg}.${name}` : name);
    }
  }
  return names;
}
