// Module Graph: fold file-level import edges into modules.
// Grouping precedence: explicit `modules.groups` > package boundary (a directory
// holding package.json / pyproject.toml / __init__.py) > directory depth.
// Java has no package marker files: unless `modules.depth` is configured, its
// modules are Maven/Gradle modules, or packages in a single-module build.
// Files whose role is listed in `modules.excludeRoles` (default test, generated)
// are dropped from the graph but counted, so the omission stays visible.
import { matcher } from '../core/index.mjs';
import { PACKAGE_MARKERS, JAVA_BUILD_MARKERS } from '../extract/shared/files.mjs';
import { createHash } from 'node:crypto';

const PACKAGE_MARKER_SET = new Set(PACKAGE_MARKERS);
const JAVA_BUILD_MARKER_SET = new Set(JAVA_BUILD_MARKERS);

export function buildModuleGraph(facts, config = {}) {
  const options = { depth: 2, excludeRoles: ['test', 'generated'], groups: {}, packageBoundaries: true, ...(config.modules || {}) };
  const lang = facts.repository.language;
  const isTs = lang === 'ts';
  const packageLanguage = lang === 'java' || lang === 'kotlin' ? lang : null;
  const countEager = lang !== 'java' && lang !== 'kotlin' && lang !== 'rust' && lang !== 'c' && lang !== 'cpp';
  const excluded = new Set(options.excludeRoles);
  const groupMatchers = Object.entries(options.groups).map(([id, globs]) => [id, matcher(Array.isArray(globs) ? globs : [globs])]);
  // Adapters list only parsed sources in `files`; marker files such as
  // package.json and pyproject.toml arrive separately in `packageMarkers`.
  const packageDirs = options.packageBoundaries && options.depth > 0
    ? collectBoundaryDirs(facts.packageMarkers || [], PACKAGE_MARKER_SET, facts.files) : new Set();
  packageDirs.delete(''); // A root package never refines directory grouping.
  const java = packageLanguage && options.packageBoundaries && config.modules?.depth === undefined
    ? javaModules(facts.files.filter((f) => !excluded.has(f.role) && !groupMatchers.some(([, match]) => match(f.path))).map((f) => f.path), facts.packageMarkers || [], packageLanguage) : null;

  // The innermost JS/TS source root is a sub-application boundary, even without a
  // package.json in that directory. Split at its first child instead of folding
  // every feature into <app>/src or the enclosing package. Root src/* keeps the
  // established depth-two behavior. An explicit depth or disabled package
  // boundaries opts into the original directory policy; explicit groups win.
  const tsKeys = new Map();
  if (isTs && options.packageBoundaries && config.modules?.depth === undefined) {
    for (const file of facts.files) {
      if (excluded.has(file.role) || groupMatchers.some(([, match]) => match(file.path))) continue;
      const key = nestedTsSourceKey(file.path);
      if (key !== undefined) tsKeys.set(file.path, key);
    }
  }

  let goKeys = lang === 'go' && options.packageBoundaries && config.modules?.depth === undefined
    ? new Map((facts.languageScope?.packages || []).flatMap(pkg => pkg.files.map(file => [file, pkg.path]))) : null;
  if (lang === 'rust' && options.packageBoundaries && config.modules?.depth === undefined) {
    const owners = new Map();
    for (const crate of facts.languageScope?.crates || []) for (const file of crate.files) {
      const keys = owners.get(file) || new Set(); keys.add(`rust:${crate.id}`); owners.set(file, keys);
    }
    goKeys = new Map([...owners].map(([file, keys]) => [file, keys.size === 1 ? [...keys][0] : `rust-shared-source:${file}`]));
  }
  const fileModule = new Map();
  const modules = new Map();
  const languageKeys = goKeys || java?.keys || tsKeys;
  let excludedFiles = 0;
  for (const file of facts.files) {
    if (excluded.has(file.role)) { excludedFiles += 1; continue; }
    const key = moduleKey(file.path, groupMatchers, packageDirs, options.depth, languageKeys);
    // A root-level file is its own module (main.py, config.py): such files
    // are entry points or shared constants with opposite roles, and folding
    // them together manufactures cycles that the code does not have.
    let mod = modules.get(key);
    if (mod === undefined) {
      const rootFile = key.startsWith('file:');
      const label = rootFile ? key.slice(5) : key === '' ? '(root)' : key;
      mod = { label, path: rootFile ? '' : key, files: [], loc: 0, fanIn: 0, fanOut: 0, outEdges: new Map() };
      modules.set(key, mod);
    }
    mod.files.push(file.path);
    mod.loc += file.loc;
  }

  const ids = uniqueModuleIds([...modules.keys()]);
  for (const [key, mod] of modules) {
    mod.id = ids.get(key);
    for (const file of mod.files) fileModule.set(file, mod);
  }

  const edgeList = [];
  const incoming = new Map(); // file -> count of cross-module incoming edges (entry selection)
  for (const imp of facts.imports) {
    if (!imp.resolved) continue;
    const fromMod = fileModule.get(imp.from);
    const toMod = fileModule.get(imp.to);
    if (fromMod === undefined || toMod === undefined || fromMod === toMod) continue;
    let edge = fromMod.outEdges.get(toMod);
    if (edge === undefined) {
      edge = { from: fromMod.id, to: toMod.id, weight: 0, kinds: { eager: 0 }, evidence: [] };
      fromMod.outEdges.set(toMod, edge);
      edgeList.push(edge);
      fromMod.fanOut += 1;
      toMod.fanIn += 1;
    }
    edge.weight += 1;
    edge.kinds[imp.kind] = (edge.kinds[imp.kind] || 0) + 1;
    if (imp.lazy) edge.kinds.lazy = (edge.kinds.lazy || 0) + 1;
    if (imp.typeOnly) edge.kinds.typeOnly = (edge.kinds.typeOnly || 0) + 1;
    if (imp.conditional) edge.kinds.conditional = (edge.kinds.conditional || 0) + 1;
    if (imp.implicit) edge.kinds.implicit = (edge.kinds.implicit || 0) + 1;
    const deferred = isTs && imp.kind === 'dynamic';
    if (countEager && !imp.lazy && !imp.typeOnly && !imp.conditional && !deferred) edge.kinds.eager = (edge.kinds.eager || 0) + 1;
    if (edge.evidence.length < 5) {
      const evidence = { file: imp.from, line: imp.line, to: imp.to };
      if (imp.contexts) evidence.contexts = imp.contexts;
      if (imp.lazy) evidence.lazy = true;
      if (imp.typeOnly) evidence.typeOnly = true;
      if (imp.conditional) evidence.conditional = true;
      if (imp.implicit) evidence.implicit = true;
      if (deferred) evidence.deferred = true;
      edge.evidence.push(evidence);
    }
    incoming.set(imp.to, (incoming.get(imp.to) || 0) + 1);
  }

  const moduleList = [...modules.values()].map((m) => ({
    id: m.id,
    label: m.label,
    path: m.path,
    files: m.files.length,
    loc: m.loc,
    fanIn: m.fanIn,
    fanOut: m.fanOut,
    instability: m.fanIn + m.fanOut === 0 ? null : round(m.fanOut / (m.fanIn + m.fanOut)),
    entry: pickEntries(m.files, incoming),
  })).sort((a, b) => compareText(a.id, b.id));

  const edges = edgeList
    .map((e) => ({ ...e, kinds: Object.fromEntries(Object.entries(e.kinds).sort()) }))
    .sort((a, b) => compareText(a.from, b.from) || compareText(a.to, b.to));

  return {
    schema_version: 1,
    repository: facts.repository,
    grouping: { depth: options.depth, packageBoundaries: options.packageBoundaries, groups: Object.keys(options.groups).sort(), ...(java ? { [packageLanguage]: java.strategy } : {}), ...(tsKeys.size ? { typescript: 'nested-source-roots-v2' } : {}) },
    excluded: { roles: [...excluded].sort(), files: excludedFiles },
    modules: moduleList,
    fileModules: Object.fromEntries([...fileModule].sort(([a], [b]) => compareText(a, b)).map(([file, mod]) => [file, mod.id])),
    edges,
    unresolved: facts.unresolved,
  };
}

function collectBoundaryDirs(paths, markerSet, files) {
  const dirs = new Set();
  for (const p of paths) addBoundaryDir(p, markerSet, dirs);
  if (files) for (const file of files) addBoundaryDir(file.path, markerSet, dirs);
  return dirs;
}

function addBoundaryDir(filePath, markerSet, dirs) {
  const slash = filePath.lastIndexOf('/');
  if (markerSet.has(filePath.slice(slash + 1))) dirs.add(filePath.slice(0, Math.max(0, slash)));
}

function nearestBoundary(dir, boundaries) {
  if (boundaries.size === 0) return undefined;
  for (;;) {
    if (boundaries.has(dir)) return dir;
    if (dir === '') return undefined;
    dir = dir.slice(0, Math.max(0, dir.lastIndexOf('/')));
  }
}

function nestedTsSourceKey(filePath) {
  const lastSlash = filePath.lastIndexOf('/');
  if (lastSlash <= 0) return undefined;
  const dir = filePath.slice(0, lastSlash);
  if (dir.endsWith('/src')) return dir;
  const srcPos = dir.lastIndexOf('/src/');
  if (srcPos === -1) return undefined;
  const nextSlash = dir.indexOf('/', srcPos + 5);
  return nextSlash === -1 ? dir : dir.slice(0, nextSlash);
}

// A Maven/Gradle module is Java's build unit at any depth. A single build
// module would fold every file together and leave nothing to compare, so it
// is split by package: within each conventional source root `src/<set>/java`,
// at the first directory below the one that root's files share, such as
// `src/main/java/org/x/<package>`. Files outside those roots keep directory
// depth. A tree without conventional roots splits below its shared prefix.
const SOURCE_ROOT = /^(?:.*\/)?src\/[^/]+\/java(?=\/)/;
const KOTLIN_SOURCE_ROOT = /^(?:.*\/)?src\/[^/]+\/kotlin(?=\/)/;

function javaModules(paths, markers, language = 'java') {
  const sourceRoot = language === 'kotlin' ? KOTLIN_SOURCE_ROOT : SOURCE_ROOT;
  // No analyzed file below the root is left after explicit groups: no Java default applies.
  if (!paths.some((p) => p.includes('/'))) return null;
  const buildDirs = collectBoundaryDirs(markers, JAVA_BUILD_MARKER_SET);
  const nested = paths.filter((p) => p.includes('/'));
  if (buildDirs.size > 1) {
    const owner = new Map(nested.map((p) => [p, nearestBoundary(p.slice(0, p.lastIndexOf('/')), buildDirs)]));
    // Files outside every build module keep directory-depth grouping.
    if (new Set([...owner.values()].filter((dir) => dir !== undefined)).size > 1) return { strategy: 'build-modules', keys: owner };
  }
  const roots = new Map();
  for (const p of nested) {
    const root = p.match(sourceRoot)?.[0];
    if (root === undefined) continue;
    if (!roots.has(root)) roots.set(root, []);
    roots.get(root).push(p);
  }
  const keys = new Map();
  const split = (base, files) => {
    const offset = base ? base.length + 1 : 0;
    const dirs = files.map((p) => p.slice(offset, p.lastIndexOf('/')).replace(/^\/+|\/+$|\/(?=\/)/g, ''));
    // Files directly in the base (module-info.java, default-package classes)
    // form its own module and do not narrow the split.
    let shared;
    for (const dir of dirs) {
      if (dir === '') continue;
      shared ??= dir;
      while (shared && !(dir.startsWith(shared) && (dir.length === shared.length || dir[shared.length] === '/'))) {
        shared = shared.slice(0, Math.max(0, shared.lastIndexOf('/')));
      }
    }
    const firstChild = shared ? shared.length + 1 : 0;
    files.forEach((p, i) => {
      const slash = dirs[i].indexOf('/', firstChild);
      const dir = slash === -1 ? dirs[i] : dirs[i].slice(0, slash);
      keys.set(p, base && dir ? `${base}/${dir}` : base || dir);
    });
  };
  if (roots.size) for (const [root, files] of roots) split(root, files);
  else split('', nested);
  return { strategy: 'packages', keys };
}

function moduleKey(filePath, groupMatchers, packageDirs, depth, languageKeys) {
  for (const [id, match] of groupMatchers) if (match(filePath)) return id;
  const languageKey = languageKeys.get(filePath);
  if (languageKey !== undefined) return languageKey;
  const dir = filePath.slice(0, Math.max(0, filePath.lastIndexOf('/')));
  if (dir === '') return `file:${filePath}`;
  // A package boundary only refines grouping within the depth budget: a package
  // deeper than `depth` folds into its depth-level ancestor like any other dir.
  const byDepth = prefixAtDepth(dir, depth);
  return nearestBoundary(byDepth, packageDirs) ?? byDepth;
}

function prefixAtDepth(dir, depth) {
  if (depth === undefined || depth === Infinity) return dir;
  const segments = Math.trunc(depth);
  if (!(segments > 0)) return '';
  let slash = -1;
  for (let i = 0; i < segments; i += 1) {
    slash = dir.indexOf('/', slash + 1);
    if (slash === -1) return dir;
  }
  return dir.slice(0, slash);
}

function moduleId(key) {
  if (key === '') return 'root';
  const base = key.startsWith('file:') ? key.slice(5).replace(/\.[^.]+$/, '') : key;
  const slug = base.replace(/[^A-Za-z0-9_]+/g, '-').replace(/^-|-$/g, '').toLowerCase();
  return !slug ? 'module' : /^[a-z0-9]/.test(slug) ? slug : `module-${slug}`;
}

function uniqueModuleIds(keys) {
  const bases = new Map();
  const counts = new Map();
  for (const key of keys) {
    const base = moduleId(key);
    bases.set(key, base);
    counts.set(base, (counts.get(base) || 0) + 1);
  }
  // Reserve every readable base, including names that look like a suffix we
  // might generate. Existing non-colliding maps keep their current IDs.
  const used = new Set(counts.keys());
  const ids = new Map();
  for (const key of [...keys].sort(compareText)) {
    const base = bases.get(key);
    if (counts.get(base) === 1) { ids.set(key, base); continue; }
    const suffix = createHash('sha256').update(key).digest('hex').slice(0, 12);
    let id = `${base}-${suffix}`;
    while (used.has(id)) id += '-x';
    used.add(id); ids.set(key, id);
  }
  return ids;
}

function pickEntries(files, incoming) {
  if (files.length <= 1) return [...files];
  return files
    .map((file) => {
      const base = file.slice(file.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '');
      const named = /^(index|__init__|main|cli|app)$/.test(base) ? 1 : 0;
      return { file, imports: incoming.get(file) || 0, named };
    })
    .sort((a, b) => b.imports - a.imports || b.named - a.named || compareText(a.file, b.file))
    .slice(0, 3)
    .map(({ file }) => file);
}

function round(value) { return Math.round(value * 1000) / 1000; }
function compareText(a, b) { return a < b ? -1 : a > b ? 1 : 0; }
