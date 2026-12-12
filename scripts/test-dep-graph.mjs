import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { isBuiltin } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { containedBy } from '../archify/renderers/shared/path-semantics.mjs';

const repo = fileURLToPath(new URL('../', import.meta.url));
const globals = ['package.json', 'pnpm-lock.yaml', 'scripts/run-tests.mjs', 'scripts/test-runner-options.mjs',
  'scripts/test-cache.mjs', 'scripts/test-dep-graph.mjs'];
const sha = data => createHash('sha256').update(data).digest('hex');
const ordered = object => Object.keys(object).sort().map(key => [key, object[key]]);
const relative = (root, file) => path.relative(root, file).split(path.sep).join('/');
const outside = name => !name || name === '..' || name.startsWith('../') || path.isAbsolute(name);

function environment({ nodeVersion = process.versions.node, platform = process.platform, arch = process.arch,
  chromePath = process.env.ARCHIFY_CHROME, extraEnv = {} } = {}) {
  const env = {};
  for (const name of Object.keys(process.env)) {
    if (/^(ARCHIFY_(?!TEST_CACHE|UPDATE_CACHE)|LANG$|LC_|TZ$|NODE_OPTIONS$)/i.test(name)) env[name] = process.env[name];
  }
  return [nodeVersion, platform, arch, chromePath, ordered(env), ordered(extraEnv)];
}

function embeddedScript(source, index) {
  // Some suites pass an entire second program as a string to node --eval.
  for (const match of source.matchAll(/`(?:\\[\s\S]|[^`\\])*`/g)) {
    if (match.index > index) break;
    if (match.index + match[0].length > index) return true;
  }
  return false;
}

// Recognize a conservative subset of ESM. Never execute a module to
// discover its imports. Unresolved expressions must not produce cache keys.
function inputs(name, source) {
  const files = new Set();
  const scopes = new Set();
  let cacheable = true;
  const local = value => path.posix.join(path.posix.dirname(name), value);
  const add = file => {
    if (outside(file) || /[\\%?#]|\$\{/.test(file)) cacheable = false;
    else files.add(file);
  };
  const unknown = () => {
    cacheable = false;
    scopes.add('archify');
    scopes.add('test/fixtures');
  };
  const modulePath = specifier => {
    if (specifier.startsWith('./') || specifier.startsWith('../')) add(local(specifier.split(/[?#]/)[0]));
    else if (!isBuiltin(specifier)) unknown();
  };

  for (const match of source.matchAll(/(?<!@|--)\bimport\b(?!\s*\.|['"]\s*[,;])|\bexport(?=\s*(?:\*|\{|\/))/g)) {
    const prefix = source.slice(source.lastIndexOf('\n', match.index) + 1, match.index);
    if (prefix.trimStart().startsWith('//')) continue;
    const rest = source.slice(match.index).replace(/^(import|export)(?:\s*\/\*[\s\S]*?\*\/)+/, '$1 ');
    const dynamic = /^import\s*\(/.test(rest);
    const literal = dynamic
      ? /^import\s*\(\s*(['"`])([^'"`\n]+)\1\s*[,)]/.exec(rest)
      : /^(?:import\s*|(?:import|export)\s*(?:[\w$]+\s*,?\s*)?(?:\*\s*(?:as\s+[\w$]+)?|\{[^}]*\})?\s*from\s*)(['"])([^'"\n]+)\1/.exec(rest);
    if (literal && !/\$\{|\\/.test(literal[2])) {
      modulePath(literal[2]);
    } else if (!/^export\s*\{[^}]*\}\s*(?:;|$)/.test(rest)) {
      // Inline stages choose a renderer from the packaged entrypoint table.
      if (name === 'archify/renderers/shared/artifact-stages.mjs' && rest.startsWith('import(pathToFileURL(script).href)')) scopes.add('archify');
      else unknown();
      if (name.startsWith('test/') && dynamic && !/['"]await $/.test(prefix) && !embeddedScript(source, match.index)
          && !/^import\(pathToFileURL\(path.join\(repoRoot, ['"]scripts/.test(rest)) scopes.add('test/helpers');
    }
  }

  // A renderer can load catalogs, templates and generated validators at
  // runtime. Its input boundary includes the packaged tree, even for a call
  // through a helper or a Node subprocess.
  const packaged = name.startsWith('archify/');
  const renderer = /\.\.\/archify\/renderers\/[^'"]+\/render-[\w-]+\.mjs/.test(source)
    && /\bmkdtempSync\(/.test(source) && /\b(?:spawnSync|execFileSync)\(process\.execPath,/.test(source);
  if (renderer) {
    scopes.add('archify');
    scopes.add('test/fixtures');
  }
  if (/\b(?:require|createRequire|eval|readdirSync|readdir|opendirSync|opendir|globSync|glob)\s*\(|build-zip\.sh|bin\/archify\.mjs|ARCHIFY_CHROME/.test(source)
      || /['"](?:node:)?child_process['"]/.test(source) && !packaged && !renderer) unknown();
  if (/\bprocess\.env\.(?!ARCHIFY_|LANG\b|LC_|TZ\b)\w+/.test(source)) unknown();
  if (name.startsWith('test/') && /helpers\/(?:\$\{|['"`])|['"]helpers['"]\s*,\s*[^'"`\s]/.test(source)) {
    scopes.add('test/helpers');
    cacheable = false;
  }

  // Record the expression and its span together: recognizing a read is
  // safe only if the entire argument contributed a dependency.
  const expressions = new Map();
  const record = (match, file) => {
    add(file);
    expressions.set(match.index, match.index + match[0].length);
  };
  for (const match of source.matchAll(/new\s+URL\s*\(\s*(['"`])([^'"`\n]+)\1\s*,\s*import\.meta\.url\s*\)/g)) {
    const value = match[2];
    if (/^(?:\.\.?\/)+$/.test(value)) continue;
    if (value.includes('${') || value.endsWith('/')) {
      if (packaged) scopes.add('archify');
      else unknown();
    } else record(match, local(value));
  }
  const joins = /\b(?:path\.)?(?:join|resolve)\(\s*(?:(root|repoRoot|skillRoot|__dirname|import\.meta\.dirname)\s*,\s*)?((?:['"`][\w./ -]+['"`]\s*,?\s*)+)\)/g;
  for (const match of source.matchAll(joins)) {
    const [, base, args] = match;
    const parts = [...args.matchAll(/['"`]([^'"`]+)['"`]/g)].map(part => part[1]);
    const file = path.posix.join(...parts);
    if (base === '__dirname' || base === 'import.meta.dirname') record(match, local(file));
    else if (base === 'skillRoot' || (base === 'root' && packaged)) record(match, path.posix.join('archify', file));
    else if (base || /^(archify|test\/(helpers|fixtures))\//.test(file) || (match[0].startsWith('path.') && !/^test\//.test(file))) record(match, file);
  }
  for (const [, file] of source.matchAll(/['"`]((?:archify|test\/fixtures)\/[\w./-]+\.[\w-]+)['"`]/g)) add(path.posix.normalize(file));

  const reads = /\b(?:readFileSync|readFile|existsSync|l?statSync|createReadStream|accessSync|openSync|readlinkSync)\s*\(\s*/g;
  for (const match of source.matchAll(reads)) {
    const start = match.index + match[0].length;
    const end = expressions.get(start);
    if (end && /^\s*[,)]/.test(source.slice(end))) continue;
    const expr = source.slice(start);
    const literal = /^(['"`])([^'"`\n]+)\1\s*[,)]/.exec(expr);
    if (literal) add(path.posix.normalize(literal[2]));
    else if (packaged) scopes.add('archify');
    else if (!renderer || !/^(?:output|report)\s*[,)]/.test(expr)) unknown();
  }
  if (!packaged && /\b(?:readFileSync|readFile|readdirSync|readdir|existsSync)\s+as\b|\bfs\s*\[|\bprocess\.env\s*\[/.test(source)) unknown();
  return { files, scopes, cacheable };
}

// Memoization lasts for one snapshot only. Editing a file in the same process
// (even with identical length and mtime) must change the next fingerprint.
export function createTestGraph(root = repo) {
  root = fs.realpathSync(root);
  const nodes = new Map();
  const hashes = new Map();
  const normalize = file => relative(root, path.resolve(root, file));

  function digest(name, parse = false) {
    if (outside(name) || /(^|\/)(?:\.git|node_modules|\.env[^/]*)(\/|$)/.test(name)) throw new Error('Unsafe input');
    const file = path.join(root, name);
    let cursor = root;
    for (const part of name.split('/')) {
      cursor = path.join(cursor, part);
      if (fs.lstatSync(cursor).isSymbolicLink()) throw new Error('Linked input');
    }
    if (containedBy(root, file).status !== 'match') throw new Error('Linked input');
    const stat = fs.statSync(file);
    if (stat.isDirectory()) {
      if (parse) throw new Error('Directory reference');
      const children = fs.readdirSync(file).sort().filter(child => child !== 'node_modules');
      return sha(JSON.stringify(children.map(child => {
        const entry = name + '/' + child;
        if (!hashes.has(entry)) hashes.set(entry, digest(entry));
        return [child, hashes.get(entry)];
      })));
    }
    if (!stat.isFile()) throw new Error('Non-file input');
    const bytes = fs.readFileSync(file);
    if (parse && /\.[cm]?js$/.test(name)) nodes.set(name, inputs(name, bytes.toString()));
    return sha(bytes);
  }

  function closure(file) {
    const files = new Set([normalize(file)]);
    const scopes = new Set();
    let cacheable = true;
    for (const name of files) {
      if (!nodes.has(name)) {
        try {
          hashes.set(name, digest(name, true));
          if (!nodes.has(name)) nodes.set(name, { files: [], scopes: [], cacheable: true });
        } catch {
          nodes.set(name, { files: [], scopes: [], cacheable: false });
        }
      }
      const node = nodes.get(name);
      for (const dep of node.files) files.add(dep);
      for (const scope of node.scopes) scopes.add(scope);
      cacheable &&= node.cacheable;
    }
    return { files, scopes, cacheable };
  }

  function fingerprint(file, options) {
    const { files, scopes, cacheable } = closure(file);
    if (!cacheable) return null;
    try {
      for (const name of [...globals, ...scopes]) {
        if (fs.existsSync(path.join(root, name))) files.add(name);
      }
      const entries = [...files].sort().map(name => {
        if (!hashes.has(name)) hashes.set(name, digest(name));
        return [name, hashes.get(name)];
      });
      return sha(JSON.stringify([root, normalize(file), environment(options), entries]));
    } catch {
      return null;
    }
  }

  function select(changes, tests) {
    if (!changes.length || !tests.length) return { mode: 'full', reason: 'Empty change set or test inventory' };
    const reverse = new Map();
    for (const test of tests) {
      const { files, scopes } = closure(test);
      if (!hashes.has(normalize(test))) return { mode: 'full', reason: `Unreadable test: ${test}` };
      for (const dir of scopes) files.add(dir + '/');
      for (const key of files) {
        if (!reverse.has(key)) reverse.set(key, new Set());
        reverse.get(key).add(test);
      }
    }
    const selected = new Set();
    for (const change of changes) {
      const name = normalize(change);
      if (outside(name) || globals.includes(name) || /(?:^|\/)(?:package(?:-lock)?\.json|pnpm-lock\.yaml)$/.test(name)
          || (!reverse.has(name) && (!/^(?:archify|test\/(?:helpers|fixtures))\//.test(name)
            || !fs.existsSync(path.join(root, name))))) {
        return { mode: 'full', reason: `Unknown or global input: ${change}` };
      }
      if (name.startsWith('test/helpers/') && !reverse.has(name) && !reverse.has('test/helpers/')) {
        return { mode: 'full', reason: `Unknown helper: ${change}` };
      }
      for (const test of reverse.get(name) ?? []) selected.add(test);
      for (const dir of ['archify/', 'test/fixtures/', 'test/helpers/']) {
        if (name.startsWith(dir)) for (const test of reverse.get(dir) ?? []) selected.add(test);
      }
    }
    return { mode: 'selected', files: tests.filter(test => selected.has(test)) };
  }
  return { fingerprint, select };
}

function testRoot(file) {
  if (file && path.isAbsolute(file)) {
    const folder = path.basename(path.dirname(file));
    if (folder === 'test') return path.dirname(path.dirname(file));
  }
  return repo;
}

export function computeTestFingerprint(testFile, options) {
  return createTestGraph(options?.root ?? testRoot(testFile)).fingerprint(testFile, options);
}

export function selectTestsByDepGraph(changedFiles, allTestFiles, { root } = {}) {
  return createTestGraph(root ?? testRoot(allTestFiles[0])).select(changedFiles, allTestFiles);
}
