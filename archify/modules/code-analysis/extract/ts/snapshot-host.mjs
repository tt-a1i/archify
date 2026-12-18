import path from 'node:path';
import bundledTs from '../../vendor/typescript.cjs';
import { fail } from '../shared/diagnostics.mjs';
import { decodeTypeScriptText } from '../../core/index.mjs';

// Config and module resolution share captured in-root inputs. Outside inputs
// (including installed config packages) are memoized and checked before return.
export function snapshotHostTools(ts) {

function snapshotHost(root, { contents, names, assertFileUnchanged }, { capturedOnly = false } = {}) {
  const canonical = file => {
    const absolute = path.resolve(file);
    return ts.sys.useCaseSensitiveFileNames ? absolute : absolute.toLowerCase();
  };
  const files = new Set(names.map(name => canonical(path.join(root, name))));
  const bytes = new Map([...contents].map(([name, data]) => [canonical(path.join(root, name)), data]));
  const directories = new Set([canonical(root)]);
  const children = new Map();
  const entry = dir => {
    const key = canonical(dir);
    if (!children.has(key)) children.set(key, { files: new Set(), directories: new Set() });
    return children.get(key);
  };
  entry(root);
  for (const name of names) {
    const absolute = path.join(root, name);
    entry(path.dirname(absolute)).files.add(path.basename(absolute));
    let dir = path.dirname(path.join(root, name));
    while (!directories.has(canonical(dir))) {
      directories.add(canonical(dir));
      entry(path.dirname(dir)).directories.add(path.basename(dir));
      entry(dir);
      dir = path.dirname(dir);
    }
  }
  const capturedRelative = (base, file) => {
    if (!base) return null;
    const relative = path.relative(base, file);
    if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)
      || relative.split(path.sep).some(part => part === 'node_modules' || part === '.git')) return null;
    return relative;
  };
  const captured = file => capturedRelative(root, file) !== null;
  const observed = new Map(), realpaths = new Map();
  const uncaptured = new Set();
  const live = (method, file) => {
    if (capturedOnly && !captured(file)) return method === 'getDirectories' ? [] : undefined;
    if (captured(file)) uncaptured.add(file);
    if (captured(file)) assertFileUnchanged(path.relative(root, file).split(path.sep).join('/'));
    const key = JSON.stringify([method, path.resolve(file)]);
    if (!observed.has(key)) observed.set(key, { method, file, value: ts.sys[method](file) });
    if (captured(file)) assertFileUnchanged(path.relative(root, file).split(path.sep).join('/'));
    return observed.get(key).value;
  };
  const reads = new Map(), predictionOnly = new Set();
  const readFile = file => {
    if (captured(file)) {
      const data = bytes.get(canonical(file));
      if (data !== undefined) return decodeTypeScriptText(data);
      if (!files.has(canonical(file))) return undefined;
      // Unusual config extensions are pinned on their first live read.
    }
    return live('readFile', file);
  };
  const recordRead = (file, prediction) => {
    const text = readFile(file);
    const absolute = path.resolve(file);
    if (!prediction) predictionOnly.delete(absolute);
    else if (!reads.has(absolute)) predictionOnly.add(absolute);
    reads.set(absolute, text);
    return text;
  };
  return {
    reads, realpaths, predictionOnly,
    readFile: file => recordRead(file, false),
    readForPrediction: file => recordRead(file, true),
    recordFailedLookups(locations) {
      if (!capturedOnly) return;
      // TypeScript can skip host probes for directories outside the snapshot.
      for (const file of locations ?? []) {
        if (!file.endsWith('.json')) continue;
        const absolute = path.resolve(file);
        if (!captured(absolute) && !reads.has(absolute)) reads.set(absolute, undefined);
      }
    },
    useCaseSensitiveFileNames: ts.sys.useCaseSensitiveFileNames,
    getCurrentDirectory: () => root,
    fileExists(file) {
      const exists = captured(file) ? files.has(canonical(file)) : live('fileExists', file);
      if (!exists && file.endsWith('.json')) reads.set(path.resolve(file), undefined);
      return exists;
    },
    directoryExists: dir => captured(dir) ? directories.has(canonical(dir)) : live('directoryExists', dir),
    getDirectories(dir) {
      if (!captured(dir)) return live('getDirectories', dir);
      const names = children.get(canonical(dir))?.directories || [];
      return [...names].map(name => canonical(path.join(dir, name))).sort();
    },
    realpath(file) {
      if (captured(file)) return path.resolve(file);
      const target = live('realpath', file);
      if (!target) return target;
      // Following a package link can also expand a root alias (e.g. Windows
      // 8.3). Keep the SDK target for freshness, but resolve in snapshot paths.
      const relative = capturedRelative(root, target) ?? capturedRelative(live('realpath', root), target);
      if (relative === null) return target;
      realpaths.set(file, target);
      return path.join(root, relative);
    },
    // Let TypeScript apply its own include/exclude rules to the frozen inventory.
    readDirectory(dir, extensions, excludes, includes, depth) {
      return ts.matchFiles(dir, extensions, excludes, includes, ts.sys.useCaseSensitiveFileNames,
        root, depth, current => {
          const found = children.get(canonical(current));
          return { files: [...(found?.files || [])], directories: [...(found?.directories || [])] };
        }, file => path.resolve(file));
    },
    assertUnchanged() {
      for (const file of uncaptured) assertFileUnchanged(path.relative(root, file).split(path.sep).join('/'));
      for (const { method, file, value } of observed.values()) {
        if (captured(file)) assertFileUnchanged(path.relative(root, file).split(path.sep).join('/'));
        let current;
        try { current = ts.sys[method](file); } catch { current = Symbol('unreadable'); }
        if (current !== value && !(Array.isArray(value) && Array.isArray(current) && JSON.stringify(current) === JSON.stringify(value))) fail('extract/source-changed', 'A TypeScript resolution input changed during extraction.', {
          subject: { file }, supportedFixes: ['stop concurrent configuration or dependency changes and retry analysis'],
        });
      }
    },
  };
}

return { snapshotHost };
}

export const { snapshotHost } = snapshotHostTools(bundledTs);
