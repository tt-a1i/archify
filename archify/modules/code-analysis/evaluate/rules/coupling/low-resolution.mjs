// coupling/low-resolution — Python imports name files in this tree, but the
// adapter's search paths do not reach them, so they count as third-party. A
// run like that has few or no dependencies to judge, and without this finding
// it reads as clean.
//
// An unresolved absolute import is suspect when its dotted name matches an
// analyzed file or regular package some directory down. A regular package, or
// a directory below one, is never a search path, and standard library names are
// not matched. The rule reports when suspects name at least two different
// modules (names that do not all point to the same files) and are at least half
// of all imports that look internal, so one third-party name colliding with a
// file does not trigger it. Only files in the module graph count, on both ends:
// an import of a test file is neither evidence for nor against.
import { STDLIB } from '../../../extract/py/stdlib.mjs';

export const code = 'coupling/low-resolution';
export const dimension = 'coupling';
export const severity = 'warning';
export const confidence = 0.7;
export const version = 1;

const MIN_IMPORTS = 2;
const MIN_NAMES = 2;
const MIN_SHARE = 0.5;

export function enabled(config, facts) {
  return facts?.repository?.language === 'py' && Array.isArray(facts.imports);
}

export function run({ graph, config, facts }) {
  if (!enabled(config, facts)) return [];
  const analyzed = new Set(Object.keys(graph.fileModules || {}));
  const providers = importableNames(facts.files.map((f) => f.path), facts.packageMarkers || []);
  const suspects = [];
  const provided = new Map(); // matched name → the files it could mean
  const asked = new Set(); // matched names the imports ask for
  let resolved = 0;
  for (const imp of facts.imports) {
    if (imp.implicit || !analyzed.has(imp.from)) continue;
    if (imp.resolved) { if (analyzed.has(imp.to)) resolved += 1; continue; }
    if (STDLIB.has(imp.specifier.split('.')[0])) continue;
    // `from pkg import sub` records `pkg` and asks for the file pkg.sub; the
    // package only carries it, so it is asked for when some name is not a file.
    // Which names are files is settled before the graph filter, or a test
    // member would be taken for an attribute of its package.
    // A file does not provide its own import: `redis.py` importing redis means the library.
    const filesFor = (name) => (providers.get(name) || []).filter((file) => file !== imp.from);
    const names = (imp.names || []).map((name) => `${imp.specifier}.${name}`);
    const members = names.filter((name) => filesFor(name).length);
    const wanted = members.length && members.length === names.length ? members : [...members, imp.specifier];
    const inGraph = (name) => filesFor(name).filter((file) => analyzed.has(file));
    const matched = wanted.filter((name) => inGraph(name).length);
    if (matched.length) {
      suspects.push({ file: imp.from, line: imp.line, specifier: imp.specifier });
      for (const name of matched) provided.set(name, new Set([...(provided.get(name) || []), ...inGraph(name)]));
      const found = matched.filter((name) => name !== imp.specifier);
      for (const name of found.length ? found : matched) asked.add(name);
    }
  }
  const total = resolved + suspects.length;
  const share = total ? suspects.length / total : 0;
  // `helpers` and `libs.helpers` can be two names for one file, so count file sets.
  const modules = new Set([...asked].map((name) => [...provided.get(name)].sort().join('\n'))).size;
  if (suspects.length < MIN_IMPORTS || modules < MIN_NAMES || share < MIN_SHARE) return [];
  return [{
    code, dimension, severity, confidence,
    message: `${suspects.length} of ${total} internal-looking imports did not resolve: they name files in this tree that the analyzer's search paths do not reach, so dependencies and other findings are incomplete.`,
    subject: { check: 'python-import-resolution' },
    evidence: {
      resolved, unresolved: suspects.length, share: Math.round(share * 1000) / 1000,
      imports: suspects,
      providers: [...new Set([...provided.values()].flatMap((files) => [...files]))].sort(),
      threshold: { minImports: MIN_IMPORTS, minNames: MIN_NAMES, share: MIN_SHARE },
    },
    supportedFixes: [
      'analyze the directory the import names start in (for `import app.core`, the one that holds `app/`), often a project or script directory below this one',
      'if these names are third-party packages, add coupling/low-resolution to "ignore" in the analysis config',
    ],
  }];
}

// Every dotted name a captured file could be imported by, with the files that
// provide it: each path suffix that does not start inside a regular package.
// The analyzed root is not checked, so one stray initializer there cannot
// silence the rule for the whole tree.
function importableNames(files, markers) {
  const fileSet = new Set([...files, ...markers]);
  const inPackage = (parts) => parts.some((_, i) => fileSet.has(`${parts.slice(0, i + 1).join('/')}/__init__.py`));
  const names = new Map();
  for (const file of files) {
    const parts = file.replace(/\.py$/, '').replace(/(^|\/)__init__$/, '').split('/').filter(Boolean);
    for (let i = 0; i < parts.length; i += 1) {
      if (inPackage(parts.slice(0, i))) continue;
      const name = parts.slice(i).join('.');
      if (!names.has(name)) names.set(name, []);
      names.get(name).push(file);
    }
  }
  return names;
}
