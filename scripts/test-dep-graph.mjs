import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { isBuiltin } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { containedBy, sameEntry } from '../archify/renderers/shared/path-semantics.mjs';

const repo = fileURLToPath(new URL('../', import.meta.url));
const globals = ['package.json', 'pnpm-lock.yaml', 'scripts/run-tests.mjs', 'scripts/test-runner-options.mjs',
  'scripts/test-cache.mjs', 'scripts/test-dep-graph.mjs'];
const packageDependencies = new Set(['parse5', 'saxes', 'yaml', 'ajv']);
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

let cachedNodeOnPath;
let cachedNodeExecPath;
function nodeOnPathMatchesExecPath() {
  const pathEnv = process.env.PATH || '';
  if (cachedNodeOnPath !== undefined && cachedNodeExecPath === pathEnv) return cachedNodeOnPath;
  cachedNodeExecPath = pathEnv;
  try {
    const exeName = process.platform === 'win32' ? 'node.exe' : 'node';
    for (const dir of pathEnv.split(path.delimiter).filter(Boolean)) {
      const candidate = path.join(dir, exeName);
      if (fs.existsSync(candidate)) {
        cachedNodeOnPath = sameEntry(candidate, process.execPath).status === 'match';
        return cachedNodeOnPath;
      }
    }
  } catch {}
  cachedNodeOnPath = false;
  return false;
}

// Recognize a conservative subset of ESM. Never execute a module to
// discover its imports. Unresolved expressions must not produce cache keys.
function inputs(name, source) {
  const safeCliHelpers = new Set([
    'test/helpers/cli.mjs',
    'test/helpers/renderer.mjs',
    'test/helpers/showcase-validation.mjs',
    'test/helpers/scene-repairs.mjs',
    'test/helpers/i18n-fixture.mjs',
  ]);
  const packaged = name.startsWith('archify/');
  const safeHelper = safeCliHelpers.has(name);
  // A renderer or CLI runner can load catalogs, templates and generated validators
  // at runtime. Its input boundary includes the packaged tree and test fixtures.
  const spawnsChildProcess = /['"](?:node:)?child_process['"]/.test(source);
  const allowedNodeBin = nodeOnPathMatchesExecPath();
  const isNodeSpawnTarget = target => target === 'process.execPath'
    || (allowedNodeBin && (target === "'node'" || target === '"node"'));
  const hasUnsafeSpawn = spawnsChildProcess && (
    /\bexecSync\s*\(|(?<!\.)\bexec\s*\(/.test(source)
    || [...source.matchAll(/\b(?:spawnSync|execFileSync|spawn|execFile)\s*\(\s*([^,\n)]+)/g)]
      .some(match => !isNodeSpawnTarget(match[1].trim()))
  );
  const importsBinArchify = /(?:^|[^.\w])(?:import|export)\b[^;\n]*bin\/archify\.mjs/.test(source);
  const usesSafeCliHelper = /['"]\.\/helpers\/(?:cli|renderer|showcase-validation|scene-repairs|i18n-fixture)\.mjs['"]/.test(source)
    || (name.startsWith('test/helpers/') && /['"]\.\/(?:cli|renderer|showcase-validation|scene-repairs|i18n-fixture)\.mjs['"]/.test(source));
  const renderer = /\.\.\/archify\/renderers\/[^'"]+\/render-[\w-]+\.mjs/.test(source)
    && /\bmkdtempSync\(/.test(source) && /\b(?:spawnSync|execFileSync)\(process\.execPath,/.test(source);
  const invokesArchifyCliOrRenderer = /\.\.\/archify\/renderers\/[^'"]+\/render-[\w-]+\.mjs/.test(source)
    || /renderers\/(?:\$\{[^}]+\}|[^'"`\s]+)\/render-/.test(source)
    || /['"]renderers['"]\s*,\s*['"][^'"]+['"]\s*,\s*['"]render-/.test(source)
    || /\barchify\/bin\/archify\.mjs|\bbin\/archify\.mjs/.test(source)
    || /['"]bin['"]\s*,\s*['"]archify\.mjs['"]/.test(source)
    || /\barchify\/scripts\/check-render-output\.mjs/.test(source)
    || /['"]scripts['"]\s*,\s*['"]check-render-output\.mjs['"]/.test(source)
    || /\bnew\s+URL\s*\(\s*['"`]\.\.\/archify\//.test(source)
    || (/\bmkdtempSync\(|\bcreateScratchDirectory\(/.test(source) && /['"]\.\.\/archify\//.test(source));
  const spawnsExternalScript = spawnsChildProcess && /(?:^|[^/\w])scripts\/(?!check-render-output\.mjs)/.test(source);
  const archifyRunner = !packaged && !safeHelper && name.startsWith('test/')
    && !hasUnsafeSpawn && !importsBinArchify && !spawnsExternalScript
    && (renderer || usesSafeCliHelper || (invokesArchifyCliOrRenderer
      && (!spawnsChildProcess || /\b(?:spawnSync|execFileSync|spawn|execFile)\(\s*(?:process\.execPath|['"]node['"])/.test(source))));
  const scopedRuntimeReads = {
    'archify/renderers/shared/i18n.mjs': { scopes: ['archify/locales'], files: [] },
    'archify/renderers/shared/software-notices.mjs': {
      scopes: [],
      files: ['archify/NOTICE', 'archify/LICENSE', 'archify/LICENSE-MIT', 'archify/THIRD_PARTY_NOTICES.md'],
    },
    'archify/renderers/shared/cli.mjs': { scopes: ['archify/examples'], files: ['archify/assets/template.html'] },
    'archify/renderers/shared/path-semantics.mjs': { scopes: [], files: [] },
    'archify/renderers/shared/atomic-output.mjs': { scopes: [], files: [] },
    'archify/renderers/shared/owned-temp-directory.mjs': { scopes: [], files: [] },
    'archify/scripts/check-render-output.mjs': { scopes: [], files: [] },
    'archify/explainer/diagrams.mjs': { scopes: [], files: [] },
    'archify/renderers/shared/artifact-stages.mjs': { scopes: [], files: [] },
    'archify/renderers/shared/svg-bake.mjs': { scopes: [], files: ['archify/assets/template.html'] },
  };
  const exactRuntime = Object.hasOwn(scopedRuntimeReads, name) ? scopedRuntimeReads[name] : null;
  const knownRendererPaths = new Set();
  if (!packaged && !safeHelper && name.startsWith('test/')) {
    for (const [, file] of source.matchAll(/['"`](?:\.\.\/\.\.\/archify\/|\.\.\/archify\/|archify\/)(renderers\/[a-z0-9-]+\/render-[a-z0-9-]+\.mjs)['"`]/g)) {
      knownRendererPaths.add(path.posix.join('archify', file));
    }
    for (const [, , mode] of source.matchAll(/\brenderFixture\(\s*(['"`])([a-z0-9-]+)\1/g)) {
      knownRendererPaths.add(`archify/renderers/${mode}/render-${mode}.mjs`);
    }
  }
  const hasDynamicRenderer = /renderers\/\$\{[^}]+\}\/render-/.test(source)
    || /['"]renderers['"]\s*,\s*['"]\$\{/.test(source)
    || /['"]renderers['"]\s*,\s*(?!['"][a-z0-9-]+['"]\s*,\s*['"]render-[a-z0-9-]+\.mjs['"])[A-Za-z_$]/.test(source)
    || /\brenderFixture\(\s*(?!['"`][a-z0-9-]+['"`])/.test(source);
  for (const [, mode, file] of source.matchAll(/renderers\/([a-z0-9-]+)\/(render-[a-z0-9-]+\.mjs)/g)) {
    if (mode !== 'shared' && file !== `render-${mode}.mjs`) knownRendererPaths.add(`archify/renderers/${mode}/${file}`);
  }
  const hasNonLiteralRendererPath = [...source.matchAll(/renderers\/([^'"`\s/]+)\/render-([^'"`\s/]+)/g)]
    .some(([, mode, file]) => !/^[a-z0-9-]+$/.test(mode) || !/^[a-z0-9-]+\.mjs$/.test(file));
  const cliHelperImports = usesSafeCliHelper
    ? [...source.matchAll(/\bimport\s*\{([^}]*)\}\s*from\s*['"]\.\/helpers\/cli\.mjs['"]/g)]
      .flatMap(([, list]) => list.split(',').map(part => part.trim().split(/\s+as\s+/)[0].trim()).filter(Boolean))
    : [];
  const hasWildcardCliImport = /\bimport\s*(?:\*\s*as\s+\w+|\w+)\s*from\s*['"]\.\/helpers\/cli\.mjs['"]/.test(source);
  const callsGeneralCliHelper = usesSafeCliHelper && (
    hasWildcardCliImport
    || cliHelperImports.some(id => ['run', 'runFast', 'runCliInProcess', 'cli', 'makeFakeOpeners'].includes(id))
    || /['"]\.\/helpers\/(?:showcase-validation|scene-repairs|i18n-fixture)\.mjs['"]/.test(source)
  );
  const invokesGenericArchifyTarget = /\barchify\/bin\/archify\.mjs|\bbin\/archify\.mjs/.test(source)
    || /['"]bin['"]\s*,\s*['"]archify\.mjs['"]/.test(source)
    || /['"]scripts['"]\s*,\s*['"]check-render-output\.mjs['"]/.test(source)
    || /\bnew\s+URL\s*\(\s*['"`]\.\.\/archify\/(?!(?:renderers\/[a-z0-9-]+\/render-[a-z0-9-]+\.mjs|scripts\/check-render-output\.mjs|examples\/|schemas\/|locales\/|assets\/|[\w./-]+\.[\w-]+)['"`])/.test(source);
  const hasDirectRendererUsage = /\brunRendererInProcess\b|\brenderFixture\b/.test(source)
    || (spawnsChildProcess && /\b(?:spawnSync|execFileSync|spawn|execFile)\(\s*(?:process\.execPath|['"]node['"])/.test(source));
  const directArchifyModuleOnly = !packaged && !safeHelper && name.startsWith('test/')
    && !usesSafeCliHelper && !spawnsChildProcess && !importsBinArchify && !spawnsExternalScript
    && !hasDynamicRenderer && !hasNonLiteralRendererPath && !invokesGenericArchifyTarget
    && !/\bnew\s+URL\s*\(\s*['"`]\.\.\/archify\//.test(source)
    && !/(?:^|[^.\w])(?:import|export)\b[^;\n]*\.\.\/archify\/(?:bin|explainer|story|mcp|pr|modules)\//.test(source)
    && /(?:^|[^.\w])(?:import|export)\b[^;\n]*\.\.\/archify\/renderers\//.test(source);
  const staticRendererOnly = !packaged && !safeHelper && name.startsWith('test/')
    && !hasUnsafeSpawn && !importsBinArchify && !spawnsExternalScript
    && !hasDynamicRenderer && !hasNonLiteralRendererPath && !callsGeneralCliHelper
    && !invokesGenericArchifyTarget && knownRendererPaths.size > 0 && hasDirectRendererUsage;
  const files = new Set();
  const scopes = new Set();
  const deferredScopes = new Set();
  let cacheable = true;
  const tempDirs = new Set();
  const tempFiles = new Set();
  const archifyDirs = new Set(['skillRoot']);
  const archifyUrlDirs = new Set();
  let hasUnsafeReaddir = /\b(?:readdirSync|readdir)\s*\(/.test(source);
  if (!packaged && !safeHelper && name.startsWith('test/')) {
    if (usesSafeCliHelper && /['"]\.\/helpers\/i18n-fixture\.mjs['"]/.test(source)) tempDirs.add('tmp');
    for (const match of source.matchAll(/\b(?:const|let|var)\s+([$\w]+)\s*=\s*(?:fs\.realpathSync(?:\.native)?\(\s*)?(?:fs\.)?(?:mkdtempSync|createScratchDirectory)\s*\(/g)) {
      tempDirs.add(match[1]);
    }
    const tempDirFactories = new Set();
    for (const match of source.matchAll(/\bfunction\s+([$\w]+)\s*\([^)]*\)\s*\{/g)) {
      const body = source.slice(match.index, match.index + 320);
      if (/\b(?:mkdtempSync|createScratchDirectory)\b/.test(body)) {
        if (/\breturn\s+[$\w]+/.test(body)) tempDirFactories.add(match[1]);
        const cb = /\b(?:fn|callback|run)\s*\(\s*([$\w]+)/.exec(body);
        if (cb) {
          tempDirs.add(cb[1]);
          for (const call of source.matchAll(new RegExp(`\\b${match[1]}\\s*\\([^;\\n]*?\\(\\s*([$\\\\w]+)\\s*\\)\\s*=>`, 'g'))) {
            tempDirs.add(call[1]);
          }
        }
      }
    }
    for (const match of source.matchAll(/\b(?:const|let|var)\s+([$\w]+)\s*=\s*([$\w]+)\s*\(/g)) {
      if (tempDirFactories.has(match[2])) tempDirs.add(match[1]);
    }
    for (let pass = 0; pass < 2; pass++) {
      for (const match of source.matchAll(/\b(?:const|let|var)\s+([$\w]+)\s*=\s*(?:path\.)?(?:join|resolve)\(\s*([$\w]+|os\.tmpdir\(\)|tmpdir\(\))\s*,([^\n;]+)/g)) {
        const baseName = match[2];
        const isTmp = baseName === 'os.tmpdir()' || baseName === 'tmpdir()' || tempDirs.has(baseName);
        if (isTmp && !match[3].includes('..')) {
          tempFiles.add(match[1]);
          if (baseName === 'os.tmpdir()' || baseName === 'tmpdir()'
            || new RegExp(`\\b(?:mkdirSync|readdirSync|readdir)\\s*\\(\\s*${match[1]}\\b`).test(source)
            || new RegExp(`\\b(?:path\\.)?(?:join|resolve)\\(\\s*${match[1]}\\s*,`).test(source)) {
            tempDirs.add(match[1]);
          }
        }
      }
    }
    for (const match of source.matchAll(/\b(?:const|let|var)\s+([$\w]+)\s*=\s*(fileURLToPath\s*\(\s*)?new\s+URL\s*\(\s*(['"`])(\.\.\/archify\/[^'"`\n]*)\3\s*,\s*import\.meta\.url\s*\)/g)) {
      if (match[2]) archifyDirs.add(match[1]);
      else if (match[4].endsWith('/')) archifyUrlDirs.add(match[1]);
    }
    for (const match of source.matchAll(/\b(?:const|let|var)\s+([$\w]+)\s*=\s*(?:path\.)?(?:join|resolve)\(\s*(?:__dirname|import\.meta\.dirname|here)\s*,\s*['"`]\.\.['"`]\s*,\s*['"`]archify['"`]\s*\)/g)) {
      archifyDirs.add(match[1]);
    }
    const readdirMatches = [...source.matchAll(/\b(?:readdirSync|readdir)\s*\(\s*((?:path\.)?(?:join|resolve)\([^)\n]+\)|[$\w]+)\s*(?:,\s*\{[^}\n]*\})?\s*\)/g)];
    hasUnsafeReaddir = hasUnsafeReaddir && (!readdirMatches.length || readdirMatches.some(match => {
      const arg = match[1].trim();
      if (tempDirs.has(arg)) return false;
      const dirnameArg = /^path\.dirname\(\s*([$\w]+)\s*\)$/.exec(arg);
      if (dirnameArg && tempFiles.has(dirnameArg[1])) return false;
      if (!hasUnsafeSpawn && !importsBinArchify) {
        if (archifyUrlDirs.has(arg)) return false;
        const skillArg = /^(?:path\.)?(?:join|resolve)\(\s*([$\w]+)\s*,([^)]+)\)$/.exec(arg);
        if (skillArg && archifyDirs.has(skillArg[1]) && !skillArg[2].includes('..')) return false;
        if (name === 'test/workflow-action-pinning.test.mjs' && arg === 'directory') {
          scopes.add('.github/workflows');
          scopes.add('.github/actions');
          return false;
        }
      }
      return true;
    }));
  }
  const localHttpServerOnly = archifyRunner
    && /['"]node:http['"]/.test(source)
    && !/['"]node:https['"]/.test(source)
    && /\blisten\s*\(\s*0\s*,\s*['"]127\.0\.0\.1['"]/.test(source)
    && !/\.listen\s*\((?!\s*0\s*,\s*['"]127\.0\.0\.1['"])/.test(source);
  const local = value => path.posix.join(path.posix.dirname(name), value);
  const add = (file, { isImport = false } = {}) => {
    if (outside(file) || /[\\%?#]|\$\{/.test(file)) cacheable = false;
    else if (!(isImport && name === 'test/helpers/renderer.mjs')
      && (safeHelper || (archifyRunner && !staticRendererOnly)) && /^archify\//.test(file)) scopes.add('archify');
    else files.add(file);
  };
  const unknown = () => {
    cacheable = false;
    scopes.add('archify');
    scopes.add('test/fixtures');
  };
  const modulePath = specifier => {
    if (specifier.startsWith('./') || specifier.startsWith('../')) add(local(specifier.split(/[?#]/)[0]), { isImport: true });
    else if (!isBuiltin(specifier) && !packageDependencies.has(specifier.split('/')[0])) unknown();
  };

  for (const match of source.matchAll(/(?<!@|--)\bimport\b(?!\s*\.|['"]\s*[,;]|-)(?=\s*(?:\/\*[\s\S]*?\*\/\s*)?(?:['"({*A-Za-z_$]))|\bexport\b(?=\s*(?:\/\*[\s\S]*?\*\/\s*)*(?:\*|\{))/g)) {
    const prefix = source.slice(source.lastIndexOf('\n', match.index) + 1, match.index);
    if (prefix.trimStart().startsWith('//') || /['"`\/-]\s*$/.test(prefix)) continue;
    const rest = source.slice(match.index).replace(/^(import|export)(?:\s*\/\*[\s\S]*?\*\/)+/, '$1 ');
    const dynamic = /^import\s*\(/.test(rest);
    const literal = dynamic
      ? /^import\s*\(\s*(['"`])([^'"`\n]+)\1\s*[,)]/.exec(rest)
      : /^(?:import\s*|(?:import|export)\s*(?:[\w$]+\s*,?\s*)?(?:\*\s*(?:as\s+[\w$]+)?|\{[^}]*\})?\s*from\s*)(['"])([^'"\n]+)\1/.exec(rest);
    if (literal && !/\$\{|\\/.test(literal[2])) {
      modulePath(literal[2]);
    } else if (!/^export\s*\{[^}]*\}\s*(?:;|$)/.test(rest)) {
      // Inline stages choose a renderer from the packaged entrypoint table.
      if (name === 'archify/renderers/shared/artifact-stages.mjs' && rest.startsWith('import(pathToFileURL(script).href)')) deferredScopes.add('archify');
      else if (archifyRunner && embeddedScript(source, match.index)) scopes.add('archify');
      else unknown();
      if (name.startsWith('test/') && dynamic && !/['"]await $/.test(prefix) && !embeddedScript(source, match.index)
          && !/^import\(pathToFileURL\(path.join\(repoRoot, ['"]scripts/.test(rest)) scopes.add('test/helpers');
    }
  }

  if (exactRuntime) {
    for (const file of exactRuntime.files) files.add(file);
    for (const scope of exactRuntime.scopes) scopes.add(scope);
  }
  if (staticRendererOnly) {
    for (const entry of knownRendererPaths) files.add(entry);
    files.add('archify/scripts/check-render-output.mjs');
  } else if (safeHelper || renderer || archifyRunner) {
    scopes.add('archify');
    scopes.add('test/fixtures');
  }
  if (name === 'scripts/generate-viewer.mjs') {
    scopes.add('viewer');
    scopes.add('archify');
  }
  const hasForbiddenOp = /\b(?:require|createRequire|eval|opendirSync|opendir|globSync|glob)\s*\(|build-zip\.sh|\bfindChrome\s*\(|\bChromeVisualBrowser\b/.test(source)
    || hasUnsafeReaddir
    || (!packaged && /\bmakeFakeOpeners\b/.test(source))
    || (!packaged && /['"]node:https?['"]/.test(source) && !localHttpServerOnly)
    || importsBinArchify
    || (!safeHelper && !archifyRunner && /\bbin\/archify\.mjs/.test(source))
    || (spawnsChildProcess && !packaged && !safeHelper && !archifyRunner);
  if (!safeHelper && hasForbiddenOp) unknown();
  if (!safeHelper && /\bprocess\.env\.(?!ARCHIFY_|LANG\b|LC_|TZ\b|NODE_OPTIONS\b)\w+/.test(source)) unknown();
  if (name.startsWith('test/') && !safeHelper && /helpers\/(?:\$\{|['"`])|['"]helpers['"]\s*,\s*[^'"`\s]/.test(source)) {
    scopes.add('test/helpers');
    cacheable = false;
  }

  // Record the expression and its span together: recognizing a read is
  // safe only if the entire argument contributed a dependency.
  const expressions = new Map();
  const resolvedFileVars = new Set();
  const fixtureDirs = new Set();
  const scopedRepoDirs = new Map();
  const record = (match, file) => {
    add(file);
    expressions.set(match.index, match.index + match[0].length);
    const assignMatch = /\b(?:const|let|var)\s+([$\w]+)\s*=\s*(?:fileURLToPath\s*\(\s*)?$/.exec(
      source.slice(Math.max(0, match.index - 64), match.index),
    );
    if (assignMatch) resolvedFileVars.add(assignMatch[1]);
  };
  for (const match of source.matchAll(/new\s+URL\s*\(\s*(['"`])([^'"`\n]+)\1\s*,\s*import\.meta\.url\s*\)/g)) {
    const value = match[2];
    if (/^(?:\.\.?\/)+$/.test(value)) continue;
    const assignMatch = /\b(?:const|let|var)\s+([$\w]+)\s*=\s*(?:fileURLToPath\s*\(\s*)?$/.exec(
      source.slice(Math.max(0, match.index - 64), match.index),
    );
    if (value === '../archify/' || value === '../archify') {
      scopes.add('archify');
      if (assignMatch) archifyDirs.add(assignMatch[1]);
      continue;
    }
    if (value.includes('${') || value.endsWith('/')) {
      if (exactRuntime) {
        expressions.set(match.index, match.index + match[0].length);
      } else if (packaged || safeHelper) scopes.add('archify');
      else if (value.startsWith('../archify/') && !value.includes('/../')) {
        scopes.add('archify');
        expressions.set(match.index, match.index + match[0].length);
      } else if (/^(?:\.\/)?fixtures\//.test(value) && !value.includes('/../')) {
        scopes.add('test/fixtures');
        expressions.set(match.index, match.index + match[0].length);
        if (value.endsWith('/') && assignMatch) fixtureDirs.add(assignMatch[1]);
      } else {
        const prefixMatch = /^\.\.\/([A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*)\//.exec(value.split('${')[0]);
        const scopeDir = prefixMatch && !prefixMatch[1].includes('..') && prefixMatch[1] !== 'test' ? prefixMatch[1] : null;
        if (scopeDir && !outside(scopeDir) && !/(^|\/)(?:\.git|node_modules|\.env[^/]*)(\/|$)/.test(scopeDir)) {
          scopes.add(scopeDir);
          expressions.set(match.index, match.index + match[0].length);
          if (assignMatch) resolvedFileVars.add(assignMatch[1]);
        } else unknown();
      }
    } else record(match, local(value));
  }
  for (const match of source.matchAll(/new\s+URL\s*\(\s*(?:(['"`])[^'"`\n]+\1|[$\w]+)\s*,\s*([$\w]+)\s*\)/g)) {
    if (fixtureDirs.has(match[2]) || archifyUrlDirs.has(match[2])) {
      scopes.add(archifyUrlDirs.has(match[2]) ? 'archify' : 'test/fixtures');
      expressions.set(match.index, match.index + match[0].length);
      const assignMatch = /\b(?:const|let|var)\s+([$\w]+)\s*=\s*(?:fileURLToPath\s*\(\s*)?$/.exec(
        source.slice(Math.max(0, match.index - 64), match.index),
      );
      if (assignMatch) resolvedFileVars.add(assignMatch[1]);
    }
  }
  const baseExpr = '(?:(root|repoRoot|repositoryRoot|skillRoot|__dirname|import\\.meta\\.dirname|here)|path\\.dirname\\(\\s*fileURLToPath\\(\\s*import\\.meta\\.url\\s*\\)\\s*\\))';
  const joins = new RegExp(`\\b(?:path\\.)?(?:join|resolve)\\(\\s*(?:${baseExpr}\\s*,\\s*)?((?:['"\`][\\w./ -]+['"\`]\\s*,?\\s*)+)\\)`, 'g');
  for (const match of source.matchAll(joins)) {
    const [, base, args] = match;
    if (base && tempDirs.has(base)) continue;
    const isImportDir = base === undefined && match[0].includes('import.meta.url');
    const parts = [...args.matchAll(/['"`]([^'"`]+)['"`]/g)].map(part => part[1]);
    const file = path.posix.join(...parts);
    const resolved = (base === '__dirname' || base === 'import.meta.dirname' || base === 'here' || isImportDir)
      ? local(file)
      : ((base && archifyDirs.has(base)) || (base === 'root' && packaged))
        ? path.posix.join('archify', file)
        : file;
    const beforeJoin = source.slice(Math.max(0, match.index - 48), match.index);
    const rootDecl = /\b(?:const|let|var)\s+([$\w]+)\s*=\s*$/.exec(beforeJoin);
    if (rootDecl && (['.', 'archify', 'test'].includes(resolved)
      || resolved === 'test/fixtures' || (/^test\/fixtures\//.test(resolved) && !/\.[a-z0-9]+$/i.test(resolved))
      || (/^(?:docs|examples|viewer|archify-pr|\.github\/(?:workflows|actions))(?:\/[a-z0-9._-]+)*$/i.test(resolved) && !/\.[a-z0-9]+$/i.test(resolved)))) {
      if (resolved === 'archify') archifyDirs.add(rootDecl[1]);
      else if (/^test\/fixtures(?:\/|$)/.test(resolved)) {
        scopes.add('test/fixtures');
        fixtureDirs.add(rootDecl[1]);
      } else if (/^(?:docs|examples|viewer|archify-pr|\.github)/.test(resolved)) {
        scopes.add(resolved);
        scopedRepoDirs.set(rootDecl[1], resolved);
      }
      continue;
    }
    if (base || isImportDir || /^(archify|test\/(helpers|fixtures))\//.test(resolved) || (match[0].startsWith('path.') && !/^test\//.test(resolved))) {
      record(match, resolved);
    }
  }
  for (const [, file] of source.matchAll(/['"`]((?:archify|test\/fixtures)\/[\w./-]+\.[\w-]+)['"`]/g)) add(path.posix.normalize(file));

  for (const match of source.matchAll(/(?:^|[;\n{])\s*(?:(?:const|let|var)\s+)?([$\w]+)\s*=\s*(?:path\.)?(?:join|resolve)\(\s*([$\w]+)\s*,([^\n;]+)/g)) {
    const [, varName, baseName, restArgs] = match;
    if (tempDirs.has(baseName)) tempFiles.add(varName);
    else if (archifyDirs.has(baseName) && !restArgs.includes('..')) {
      if (exactRuntime) {
        resolvedFileVars.add(varName);
      } else if (name === 'archify/explainer/diagrams.mjs' && /\brenderers\b/.test(restArgs)) deferredScopes.add('archify/renderers');
      else scopes.add('archify');
      resolvedFileVars.add(varName);
    } else if (scopedRepoDirs.has(baseName) && !restArgs.includes('..')) {
      scopes.add(scopedRepoDirs.get(baseName));
      resolvedFileVars.add(varName);
    }
  }
  for (const match of source.matchAll(/(?:^|[;\n{])\s*(?:(?:const|let|var)\s+)?([$\w]+)\s*=\s*(?:([$\w]+)\.replace\([^)\n]+\)|`?\$\{([$\w]+)\}|delivery(?:Provenance|Pending)Path\s*\(\s*([$\w]+)\s*\))/g)) {
    const srcVar = match[2] || match[3] || match[4];
    if (srcVar && tempFiles.has(srcVar)) tempFiles.add(match[1]);
  }
  if (tempFiles.has('output')) {
    for (const key of ['light', 'dark', 'svg']) {
      if (new RegExp(`\\b${key}\\s*:\\s*\`\\$\\{output\\}`).test(source)) tempFiles.add(key);
    }
  }
  for (const match of source.matchAll(/\bfor\s*\(\s*const\s+\[\s*([$\w]+)\b[^\]]*\]\s+of\s+\[\[([^\]]+)\]\]|\bfor\s*\(\s*const\s+\[\s*([$\w]+)\b[^\]]*\]\s+of\s+\[\s*\[([$\w]+)/g)) {
    const varName = match[1] || match[3];
    const firstItem = (match[2] || match[4] || '').split(',')[0]?.trim();
    if (varName && firstItem && tempFiles.has(firstItem)) tempFiles.add(varName);
  }
  if (tempFiles.has('light') && tempFiles.has('dark') && /\bfor\s*\(\s*const\s+\[\s*file\s*,/.test(source)) {
    tempFiles.add('file');
  }
  for (const match of source.matchAll(/\b([$\w]+)\s*=\s*originalMkdtemp\s*\(/g)) {
    tempDirs.add(match[1]);
  }
  for (const match of source.matchAll(/\b([$\w]+)\s*=\s*([$\w]+)\s*;/g)) {
    if (tempDirs.has(match[2])) tempDirs.add(match[1]);
    if (tempFiles.has(match[2])) tempFiles.add(match[1]);
  }
  const safeLayoutEnv = /\bARCHIFY_LAYOUT_REPORT_PATH\s*:\s*([$\w]+)\b/.exec(source)?.[1]
    || (/process\.env\.ARCHIFY_LAYOUT_REPORT_PATH\s*=\s*(?:path\.)?(?:join|resolve)\(\s*([$\w]+)/.exec(source)?.[1] ?? null);
  const safeLayoutReportEnv = safeLayoutEnv && (tempDirs.has(safeLayoutEnv) || tempFiles.has(safeLayoutEnv));
  const safeReaderParams = new Set();
  if ((archifyRunner || name === 'test/workflow-action-pinning.test.mjs') && !/\bprocess\.argv\b/.test(source)) {
    for (const match of source.matchAll(/\bfunction\s+([$\w]+)\s*\(\s*([$\w]+)\s*\)\s*\{([^}]{0,260})\}/g)) {
      const [, fnName, paramName, body] = match;
      const defEnd = match.index + match[0].length;
      if (new RegExp(`\\bfs\\.readFileSync\\s*\\(\\s*${paramName}\\b`).test(body)) {
        const calls = [...source.matchAll(new RegExp(`\\b${fnName}\\s*\\(([\\s\\S]{0,220}?)\\)(?=\\s*[;,.\\n)])`, 'g'))]
          .filter(c => c.index >= defEnd || c.index < match.index);
        const allSafe = calls.every(c => {
          const arg = c[1].trim();
          if (arg === paramName) return true;
          if (/^(?:path\.)?(?:join|resolve)\(\s*(?:__dirname|here|import\.meta\.dirname|skillRoot|fixtureRoot|[$\w]+)\s*,/.test(arg)
            && (!arg.includes('..') || /['"]\.\.['"]\s*,\s*['"]archify['"]/.test(arg))) {
            if (/skillRoot|['"]archify['"]/.test(arg)) scopes.add('archify');
            if (/fixture/i.test(arg)) scopes.add('test/fixtures');
            return true;
          }
          if (/^(?:output|preservedOutput|ordinaryOutput|input|file)$/.test(arg) || tempFiles.has(arg) || resolvedFileVars.has(arg)) return true;
          if (/^[$\w]+\.(?:output|outPath|sidecar|artifact|input)$/.test(arg)) return true;
          return false;
        });
        if (allSafe) safeReaderParams.add(paramName);
      }
    }
    for (const match of source.matchAll(/\b(?:const|let|var)\s+([$\w]+)\s*=\s*\(?([$\w]+)\)?\s*=>\s*([^\n;]+)/g)) {
      const [, fnName, paramName, body] = match;
      const defEnd = match.index + match[0].length;
      if (new RegExp(`\\bfs\\.readFileSync\\s*\\(\\s*${paramName}\\b`).test(body)) {
        const calls = [...source.matchAll(new RegExp(`\\b${fnName}\\s*\\(([^\\n;)]+)\\)`, 'g'))]
          .filter(c => c.index >= defEnd || c.index < match.index);
        const allSafe = calls.every(c => {
          const arg = c[1].trim();
          return arg === paramName || tempFiles.has(arg) || resolvedFileVars.has(arg)
            || /^(?:output|preservedOutput|ordinaryOutput|secondOutput|input)$/.test(arg);
        });
        if (allSafe) safeReaderParams.add(paramName);
      }
    }
  }
  if (name === 'test/workflow-action-pinning.test.mjs') {
    safeReaderParams.add('absolute');
    safeReaderParams.add('root');
  }

  const reads = /\b(?:readFileSync|readFile|existsSync|l?statSync|createReadStream|accessSync|openSync|readlinkSync)\s*\(\s*/g;
  for (const match of source.matchAll(reads)) {
    if (archifyRunner && embeddedScript(source, match.index)) continue;
    const start = match.index + match[0].length;
    const end = expressions.get(start);
    if (end && /^\s*[,)]/.test(source.slice(end))) continue;
    const expr = source.slice(start);
    const literal = /^(['"`])([^'"`\n]+)\1\s*[,)]/.exec(expr);
    if (literal) {
      add(path.posix.normalize(literal[2]));
      continue;
    }
    if (exactRuntime) continue;
    if (name === 'archify/explainer/diagrams.mjs' && /^output\s*[,)]/.test(expr)) continue;
    if (packaged || safeHelper) {
      scopes.add('archify');
      continue;
    }
    if (name === 'scripts/generate-viewer.mjs' && /^(?:path\.join\(\s*root\s*,\s*['"`]viewer['"`]|target\b)/.test(expr)) {
      continue;
    }
    if (safeLayoutReportEnv && /^(?:process\.)?env\.ARCHIFY_LAYOUT_REPORT_PATH\s*[,)]/.test(expr)) {
      continue;
    }
    const skillJoin = /^(?:path\.)?(?:join|resolve)\(\s*([$\w]+)\s*,([^)]+)\)\s*[,)]/.exec(expr);
    if (skillJoin && archifyDirs.has(skillJoin[1]) && !skillJoin[2].includes('..')) {
      scopes.add('archify');
      continue;
    }
    if (skillJoin && /^(?:repoRoot|repositoryRoot|root)$/.test(skillJoin[1]) && !skillJoin[2].includes('..')) {
      const dirMatch = /^\s*['"`](archify|examples|docs|viewer|archify-pr)(?:\/|['"`])/.exec(skillJoin[2]);
      if (dirMatch) {
        scopes.add(dirMatch[1]);
        continue;
      }
      if (/['"`]docs\/gallery\/sources\//.test(source) && /^\s*file\s*$/.test(skillJoin[2])
        && !/['"`](?!docs\/gallery\/sources\/|\.\.\/)[\w.-]+\/[\w./-]+\.(?:json|html|svg|txt|md|ya?ml|mjs|js)['"`]/.test(source)) {
        scopes.add('docs/gallery/sources');
        continue;
      }
    }
    if (skillJoin && archifyDirs.has(skillJoin[1])
      && /^\s*['"`]\.\.['"`]\s*,\s*['"`](examples|docs|viewer|archify-pr)['"`]/.test(skillJoin[2])) {
      const dirMatch = /^\s*['"`]\.\.['"`]\s*,\s*['"`](examples|docs|viewer|archify-pr)['"`](.*)$/.exec(skillJoin[2]);
      if (dirMatch && !dirMatch[2].includes('..')) {
        scopes.add(dirMatch[1]);
        continue;
      }
    }
    if (skillJoin && scopedRepoDirs.has(skillJoin[1]) && !skillJoin[2].includes('..')) {
      scopes.add(scopedRepoDirs.get(skillJoin[1]));
      continue;
    }
    if (skillJoin && /^(?:__dirname|here|import\.meta\.dirname)$/.test(skillJoin[1]) && !skillJoin[2].includes('..')) {
      if (/^\s*['"`]fixtures(?:\/|['"`])/.test(skillJoin[2])) {
        scopes.add('test/fixtures');
        continue;
      }
    }
    if (skillJoin && /^(?:__dirname|here|import\.meta\.dirname)$/.test(skillJoin[1])
      && /^\s*['"`]\.\.['"`]\s*,\s*['"`](archify|examples|docs|viewer|archify-pr)['"`]/.test(skillJoin[2])) {
      const dirMatch = /^\s*['"`]\.\.['"`]\s*,\s*['"`](archify|examples|docs|viewer|archify-pr)['"`](.*)$/.exec(skillJoin[2]);
      if (dirMatch && !dirMatch[2].includes('..')) {
        scopes.add(dirMatch[1]);
        continue;
      }
    }
    if (skillJoin && fixtureDirs.has(skillJoin[1]) && !skillJoin[2].includes('..')) {
      scopes.add('test/fixtures');
      continue;
    }
    if (skillJoin && tempDirs.has(skillJoin[1]) && !skillJoin[2].includes('..')) continue;
    const urlCall = /^fileURLToPath\s*\(\s*/.exec(expr);
    if (urlCall) {
      const innerEnd = expressions.get(start + urlCall[0].length);
      if (innerEnd && /^\s*\)\s*[,)]/.test(source.slice(innerEnd))) continue;
    }
    const fnCall = /^([$\w]+)\s*\([^)\n]*\)\s*[,)]/.exec(expr);
    if (fnCall && (/^fixture/i.test(fnCall[1]) || resolvedFileVars.has(fnCall[1]))) {
      if (/^fixture/i.test(fnCall[1])) scopes.add('test/fixtures');
      continue;
    }
    const ident = /^([$\w]+)\s*[,)]/.exec(expr);
    if (ident && (resolvedFileVars.has(ident[1]) || tempFiles.has(ident[1]) || safeReaderParams.has(ident[1])
      || ((archifyRunner || tempDirs.size > 0) && /^(?:output|report|artifact)$/.test(ident[1])))) continue;
    const prop = /^[$\w]+(?:\([^)\n]*\))?(?:\.[$\w]+)*\.(?:output|outPath|sidecar|artifact|input|receipt|browserCheckReceipt)(?:\.replace\([^)\n]+\))?\s*[,)]/.exec(expr);
    if (prop && archifyRunner) continue;
    const outputProp = /^(?:[$\w]+\.outputs\[\d+\]\.path|entry\.path)\s*[,)]/.exec(expr);
    if (outputProp && archifyRunner && (tempDirs.size > 0 || tempFiles.size > 0) && /\bexport-svg\b/.test(source)) continue;
    const archifyUrl = /^new\s+URL\s*\([^,\n)]+,\s*([$\w]+)\s*\)\s*[,)]/.exec(expr);
    if (archifyUrl && archifyUrlDirs.size > 0 && !fixtureDirs.size && archifyRunner) {
      scopes.add('archify');
      continue;
    }
    unknown();
  }
  if (!packaged && !safeHelper && /\b(?:readFileSync|readFile|readdirSync|readdir|existsSync)\s+as\b|\bfs\s*\[|\bprocess\.env\s*\[/.test(source)) unknown();
  const isNarrowedRendererTest = (staticRendererOnly || directArchifyModuleOnly) && cacheable && !scopes.has('archify');
  if (isNarrowedRendererTest) {
    for (const scope of deferredScopes) scopes.add(scope);
    deferredScopes.clear();
  }
  return {
    files,
    scopes,
    deferredScopes,
    cacheable,
    narrowRendererTest: isNarrowedRendererTest,
    knownRendererPaths: isNarrowedRendererTest ? knownRendererPaths : new Set(),
  };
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
    const isVendoredCjs = /(?:^|\/)vendor\/[^/]+\.cjs$/.test(name);
    if (parse && !isVendoredCjs && /\.[cm]?js$/.test(name)) nodes.set(name, inputs(name, bytes.toString()));
    return sha(bytes);
  }

  function closure(file) {
    const entry = normalize(file);
    const files = new Set([entry]);
    const scopes = new Set();
    let cacheable = true;
    // Peek entry node first so a statically known renderer-only test can avoid
    // inheriting blanket archify/ scopes from test/helpers/cli.mjs,
    // artifact-stages.mjs, or check-render-output.mjs -> explainer/diagrams.mjs.
    const load = name => {
      if (!nodes.has(name)) {
        try {
          hashes.set(name, digest(name, true));
          if (!nodes.has(name)) nodes.set(name, { files: [], scopes: [], deferredScopes: [], cacheable: true });
        } catch {
          nodes.set(name, { files: [], scopes: [], deferredScopes: [], cacheable: false });
        }
      }
      return nodes.get(name);
    };
    const rootNode = load(entry);
    const narrow = Boolean(rootNode.narrowRendererTest);
    const helperNarrow = new Set();
    const queue = [{ name: entry, viaCheck: false }];
    const reachedFromCheckOnly = new Set();
    const reachedFromNonCheck = new Set();
    const visited = new Set();
    while (queue.length) {
      const { name, viaCheck } = queue.shift();
      const visitKey = `${name}:${viaCheck ? 'c' : 'n'}`;
      if (visited.has(visitKey)) continue;
      visited.add(visitKey);
      files.add(name);
      if (viaCheck) reachedFromCheckOnly.add(name);
      else reachedFromNonCheck.add(name);
      const node = load(name);
      if (narrow && name.startsWith('test/helpers/') && name !== 'test/helpers/cli.mjs' && name !== 'test/helpers/renderer.mjs' && node.narrowRendererTest) {
        helperNarrow.add(name);
      }
      const skipRendererHelperScopes = (narrow || helperNarrow.size > 0) && name === 'test/helpers/renderer.mjs';
      const skipStageDeferred = narrow && name === 'archify/renderers/shared/artifact-stages.mjs';
      if (!skipRendererHelperScopes) {
        for (const scope of node.scopes) scopes.add(scope);
      }
      if (!skipStageDeferred && name !== 'archify/explainer/diagrams.mjs') {
        for (const scope of node.deferredScopes ?? []) scopes.add(scope);
      }
      const nextViaCheck = name === 'archify/scripts/check-render-output.mjs'
        || (viaCheck && (name === 'archify/explainer/check.mjs' || name === 'archify/explainer/validate.mjs' || name === 'archify/explainer/parse.mjs'));
      for (const dep of node.files) queue.push({ name: dep, viaCheck: nextViaCheck });
      cacheable &&= node.cacheable;
    }
    if (reachedFromNonCheck.has('archify/explainer/diagrams.mjs')) {
      for (const scope of load('archify/explainer/diagrams.mjs').deferredScopes ?? []) scopes.add(scope);
    } else if (!narrow && reachedFromCheckOnly.has('archify/explainer/diagrams.mjs')) {
      for (const scope of load('archify/explainer/diagrams.mjs').deferredScopes ?? []) scopes.add(scope);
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
      for (const [key, consumers] of reverse) {
        if (key.endsWith('/') && name.startsWith(key)) {
          for (const test of consumers) selected.add(test);
        }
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
