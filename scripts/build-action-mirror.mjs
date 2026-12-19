#!/usr/bin/env node
/**
 * Build a standalone, GitHub Marketplace-ready mirror of `archify-action`.
 *
 * Trace static imports from the Action and its child processes. Keep the few
 * shared helpers it needs from other products without shipping their commands.
 *
 * Usage:
 *   node scripts/build-action-mirror.mjs --out <dir> [--root <repoRoot>]
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { isBuiltin } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from '../archify/modules/code-analysis/vendor/typescript.cjs';
import { sameEntry, sameLocation } from '../archify/renderers/shared/path-semantics.mjs';

const defaultRepoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const analysis = 'archify/modules/code-analysis';
const languages = ['ts', 'py', 'java', 'kotlin'];
const localeManifest = 'archify/locales/manifest.json';

// The Action calls compare, export-svg and code-analysis prepare. With a
// diagram, prepare also calls deliver. Only these subprocesses and lazy
// modules are roots. A new CLI command or URL is not an Action dependency.
const ENTRY_SEEDS = [
  'integrations/github-action/run.mjs',
  'archify/bin/archify.mjs',
  'archify/bin/delivery-update.mjs',
  'archify/delta/architecture-delta.mjs',
  'archify/renderers/architecture/render-architecture.mjs',
  'archify/renderers/shared/artifact-stages.mjs',
  'archify/renderers/shared/sidecar-path.mjs',
  'archify/renderers/shared/svg-export.mjs',
  'archify/scripts/check-render-output.mjs',
  `${analysis}/bin/prepare.mjs`,
  `${analysis}/bin/analyze-run.mjs`,
];

const EXTRA_FILES = [
  'LICENSE',
  'LICENSE-MIT',
  'NOTICE',
  'THIRD_PARTY_NOTICES.md',
  'archify/LICENSE',
  'archify/LICENSE-MIT',
  'archify/NOTICE',
  'archify/THIRD_PARTY_NOTICES.md',
  'archify/package.json',
  localeManifest,
  'archify/assets/template.html',
  'archify/assets/JetBrainsMono-OFL.txt',
  'archify/story/vendor/parse5-LICENSE.txt',
  'archify/story/vendor/entities-LICENSE.txt',
  `${analysis}/LICENSE`,
  `${analysis}/NOTICE`,
  `${analysis}/package.json`,
  `${analysis}/config/defaults.json`,
  ...['ai-task', 'baseline', 'findings', 'module-graph', 'raw-facts']
    .map(name => `${analysis}/schemas/${name}.schema.json`),
  `${analysis}/vendor/LICENSES.txt`,
  `${analysis}/extract/java/SourceBindings.java`,
  `${analysis}/extract/py/upstream/LICENSE.txt`,
  `${analysis}/extract/py/upstream/UPSTREAM.json`,
  ...['atlas.css', 'atlas.js', 'entry.css', 'overlay.css', 'overlay.js', 'verification.js']
    .map(name => `${analysis}/overlay/client/${name}`),
];

const SHARED_PATHS = new Map([
  ['archify/pr/markdown.mjs', 'archify/shared/markdown.mjs'],
  ['archify/explainer/check.mjs', 'archify/shared/diagram-markup.mjs'],
  ['archify/story/output.mjs', 'archify/shared/svg-output.mjs'],
  ...['html-parser.mjs', 'parse5-LICENSE.txt', 'entities-LICENSE.txt']
    .map(name => [`archify/story/vendor/${name}`, `archify/shared/vendor/${name}`]),
]);

const STRIPPED_MANIFESTS = new Set([
  'archify/package.json',
  `${analysis}/package.json`,
]);

const EXCLUDED_SEGMENTS = new Set([
  '.DS_Store',
  '.git',
  'docs',
  'examples',
  'node_modules',
  'test',
  'website',
]);

// Keep the existing command implementations and receipts. Do not expose the
// general dispatcher, which also offers commands the mirror cannot run.
const ACTION_CLI = `#!/usr/bin/env node
import path from 'node:path';
import { CliExit, exitFrom, fail, reportArtifactArgumentFailure, runNode, skillRoot } from './cli/runtime.mjs';
import { commandCompare } from './cli/compare-command.mjs';
import { commandDeliver } from './cli/delivery-command.mjs';
import { commandExport } from './cli/artifact-commands.mjs';

for (const name of Object.keys(process.env)) {
  if (name.toUpperCase() === 'ARCHIFY_LAYOUT_REPORT_PATH') delete process.env[name];
}
process.env.ARCHIFY_UPDATE_CHECK_DISABLED = '1';
const [command, ...args] = process.argv.slice(2);
const usage = 'archify-action: compare architecture, export-svg architecture, deliver architecture, code-analysis prepare --language ${languages.join('|')}';
try {
  if (!command || command === '--help' || command === '-h'
    || (args.length === 1 && ['--help', '-h'].includes(args[0]))
    || (command === 'code-analysis' && args[0] === 'prepare' && args.length === 2
      && ['--help', '-h'].includes(args[1]))) console.log(usage);
  else if (command === 'code-analysis' && args[0] === 'prepare') {
    exitFrom(runNode([path.join(skillRoot, 'modules/code-analysis/bin/prepare.mjs'), ...args.slice(1)]));
  } else if (args[0] !== 'architecture') fail(usage);
  else if (command === 'compare') await commandCompare(args);
  else if (command === 'export-svg') await commandExport(command, args);
  else if (command === 'deliver') await commandDeliver(args);
  else fail(usage);
} catch (error) {
  if (error instanceof CliExit) process.exitCode = error.status;
  else if (error.archifyArgument && args.includes('--json')) reportArtifactArgumentFailure(command, error);
  else throw error;
}
`;

// snapshots.mjs and engines.mjs always pass an explicit, validated language.
// Both selection and secondary coverage counts must use this same inventory.
const ACTION_ADAPTERS = `${languages.map(id => `import * as ${id} from './${id}/index.mjs';`).join('\n')}
import { fail } from './shared/diagnostics.mjs';
import { listFiles } from './shared/files.mjs';

const adapters = [${languages.join(', ')}];

export function selectAdapter(root, config, requested) {
  const adapter = adapters.find(a => a.id === requested);
  if (!adapter) fail('extract/adapter-unknown', 'Expected an Action language: ${languages.join(', ')}.');
  return adapter;
}

export function otherLanguageFiles(root, config, selectedId) {
  const files = listFiles(root, config);
  return adapters.filter(a => a.id !== selectedId)
    .map(a => ({ adapter: a.id, files: a.countSources(root, config, files) }))
    .filter(entry => entry.files > 0);
}
`;

const SOURCE_ACTION_RUN_LINE = '      run: node "$GITHUB_ACTION_PATH/run.mjs"';
const MIRROR_ACTION_RUN_LINE = '      run: node "$GITHUB_ACTION_PATH/integrations/github-action/run.mjs"';

function toPosix(relPath) {
  return relPath.split(path.sep).join('/');
}

function isExcludedRelative(relPath) {
  const parts = relPath.split('/');
  if (parts.some((part) => EXCLUDED_SEGMENTS.has(part))) return true;
  if (relPath.endsWith('.ts') || relPath.endsWith('/tsconfig.json')) return true;
  return false;
}

function isInsideRoot(repoRoot, absPath) {
  const rel = path.relative(repoRoot, absPath);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function parseModule(rel, source) {
  const file = ts.createSourceFile(rel, source, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS);
  if (file.parseDiagnostics.length) throw new Error(`Invalid runtime module ${rel}: ${file.parseDiagnostics[0].messageText}`);
  return file;
}

// These multi-purpose modules also own unrelated commands, UI and schemas.
// Follow local declarations from just the bindings we use, retaining their
// original bytes and order. Conservatively count every identifier as a use.
function selectDeclarations(rel, source, names) {
  const file = parseModule(rel, source);
  const declarations = new Map();
  const selected = new Set();
  const wanted = new Set(names);
  for (const stmt of file.statements) {
    if ((ts.isFunctionDeclaration(stmt) || ts.isClassDeclaration(stmt)) && stmt.name) declarations.set(stmt.name.text, stmt);
    if (ts.isVariableStatement(stmt)) {
      for (const decl of stmt.declarationList.declarations) declarations.set(decl.name.text, stmt);
    }
  }
  for (const name of names) {
    if (!declarations.has(name)) throw new Error(`Missing required declaration ${name} in ${rel}`);
  }
  function visit(node) {
    if (ts.isIdentifier(node)) wanted.add(node.text);
    ts.forEachChild(node, visit);
  }
  for (const name of wanted) {
    const stmt = declarations.get(name);
    if (!stmt || selected.has(stmt)) continue;
    selected.add(stmt);
    visit(stmt);
  }
  return file.statements.filter(stmt => {
    if (ts.isImportDeclaration(stmt)) {
      if (!stmt.importClause) return true;
      const { name, namedBindings } = stmt.importClause;
      return wanted.has(name?.text) || wanted.has(namedBindings?.name?.text)
        || namedBindings?.elements?.some(binding => wanted.has(binding.name.text));
    }
    // Ajv attaches evaluation metadata to each generated validator.
    if (ts.isExpressionStatement(stmt) && stmt.expression.left?.name?.text === 'evaluated') {
      return wanted.has(stmt.expression.left.expression.text);
    }
    return selected.has(stmt);
  }).map(stmt => stmt.getText(file)).join('\n') + '\n';
}

// A handful of shared modules switch features inside a function. Cut only
// branches that the Action's validated inputs and offline environment rule
// out. Edit syntax nodes, not ranges bounded by comments or template text.
function restrictFeatures(rel, source, { disabled = [], omit = [], reject = [] }) {
  const file = parseModule(rel, source);
  const edits = [];
  // Fail the build if an upstream refactor invalidates a removal rule.
  const unmatched = new Set([...disabled, ...omit, ...reject]);
  function matches(list, name) {
    if (!list.includes(name)) return false;
    unmatched.delete(name);
    return true;
  }
  function visit(node) {
    const remove = (replacement = '') => { edits.push([node.getStart(file), node.end, replacement]); };
    const condition = ts.isIfStatement(node) ? node.expression : ts.isConditionalExpression(node) ? node.condition : null;
    if (condition && matches(disabled, condition.getText(file))) {
      const fallback = node.elseStatement || node.whenFalse;
      return remove(fallback?.getText(file));
    }
    if (ts.isIfStatement(node) && matches(reject, condition.getText(file))) {
      return remove(`if (${condition.getText(file)}) throw new Error('Unsupported input for archify-action.');`);
    }
    if (ts.isFunctionDeclaration(node) && matches(omit, node.name?.text)) return remove();
    if (ts.isImportDeclaration(node) && matches(omit, node.moduleSpecifier.text)) return remove();
    if (ts.isNamedImports(node) || ts.isNamedExports(node)) {
      const keep = node.elements.filter(item => !matches(omit, item.name.text));
      if (keep.length !== node.elements.length) return remove(`{ ${keep.map(item => item.getText(file)).join(', ')} }`);
    }
    // Delivery's optional notice is disabled by snapshots.childOptions.
    if (ts.isTryStatement(node)) {
      const init = node.tryBlock.statements[0]?.declarationList?.declarations[0]?.initializer;
      const call = init && ts.isAwaitExpression(init) && init.expression;
      if (call && call.expression?.kind === ts.SyntaxKind.ImportKeyword && matches(omit, call.arguments[0].text)) return remove();
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  if (unmatched.size) throw new Error(`Unmatched Action bundle rules in ${rel}: ${[...unmatched].join(', ')}`);
  for (const [start, end, replacement] of edits.reverse()) source = source.slice(0, start) + replacement + source.slice(end);
  return source;
}

function actionSource(rel, source) {
  switch (rel) {
    case 'archify/bin/archify.mjs':
      return ACTION_CLI;
    case `${analysis}/extract/index.mjs`:
      return ACTION_ADAPTERS;
    case 'archify/bin/cli/runtime.mjs':
      return restrictFeatures(rel, source, { omit: ['prepareExplainerInput'] });
    case 'archify/bin/cli/delivery-command.mjs':
      return restrictFeatures(rel, source, {
        disabled: ["type === 'explainer'", 'explainerBundle', 'open'],
        omit: ['prepareExplainerInput', '../update-notice.mjs'],
      });
    case 'archify/bin/cli/artifact-commands.mjs':
      return restrictFeatures(rel, selectDeclarations(rel, source, ['commandExport']), {
        disabled: ['excalidraw'], omit: ['prepareExplainerInput'],
      }) + 'export { commandExport };\n';
    case 'archify/pr/markdown.mjs':
      return selectDeclarations(rel, source, ['sha256', 'escapeHtml', 'renderImage']);
    case 'archify/renderers/shared/generated-validators.mjs':
      return selectDeclarations(rel, source, ['architecture']);
    case 'archify/explainer/check.mjs':
      return selectDeclarations(rel, source, ['decodeHtmlAttr', 'decodeHtmlText', 'findExplainerMarkup', 'scanDomDiagramMarkup']);
    case 'archify/scripts/check-render-output.mjs':
      return restrictFeatures(rel, source, { omit: ['checkExplainerHtml'], reject: ['markup'] });
    case `${analysis}/bin/serve.mjs`:
      return selectDeclarations(rel, source, ['prepareAnalysisSession', 'runSessionAnalysis']);
    case `${analysis}/lib/analysis.mjs`:
      // Only built-in defaults and the Action's include/exclude globs are used.
      return restrictFeatures(rel, source, { omit: ['./external.mjs'], reject: ['config?.external != null'] });
    case `${analysis}/overlay/atlas.mjs`:
      return selectDeclarations(rel, source, ['buildAtlas', 'ATLAS_CSS', 'ATLAS_JS']);
    case `${analysis}/overlay/inject.mjs`:
      // prepare builds a temporary workbench even for offline comparisons.
      // Keep the 2D view for both standalone and diagram-backed analyses.
      return restrictFeatures(rel, source, {
        disabled: ['atlas && ir', 'atlas3d'],
        omit: ['buildAtlas3dDetail', 'ATLAS3D_CSS', 'ATLAS3D_JS', 'threeJs'],
      });
    default:
      return source;
  }
}

function readTrackedFiles(repoRoot) {
  let inside;
  try {
    inside = execFileSync('git', ['-C', repoRoot, 'rev-parse', '--is-inside-work-tree'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch (error) {
    throw new Error(`Unable to read Git tracked-file inventory for ${repoRoot}: ${error.message}`);
  }
  if (inside !== 'true') {
    throw new Error(`Source root must be a Git worktree with a tracked-file inventory: ${repoRoot}`);
  }
  const output = execFileSync('git', ['-C', repoRoot, 'ls-files', '-z', '--cached'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const tracked = new Set();
  for (const entry of output.split('\0')) {
    if (entry) tracked.add(toPosix(entry));
  }
  return tracked;
}

function assertNotSymlinkInsideRoot(repoRoot, absPath, relLabel) {
  if (!isInsideRoot(repoRoot, absPath)) {
    throw new Error(`Required action runtime path escapes repository root: ${relLabel}`);
  }
  const lstat = fs.lstatSync(absPath, { throwIfNoEntry: false });
  if (!lstat) throw new Error(`Required action runtime path is missing: ${relLabel}`);
  if (lstat.isSymbolicLink()) {
    throw new Error(`Refusing to bundle symlinked runtime path: ${relLabel}`);
  }
  if (!isInsideRoot(repoRoot, fs.realpathSync(absPath))) {
    throw new Error(`Refusing to bundle runtime path resolving outside repository root: ${relLabel}`);
  }
  return lstat;
}

function traceModule(rel, source, pending) {
  const file = parseModule(rel, source);
  const dir = path.posix.dirname(rel);
  // Visit in reverse order so relocating an import never shifts a later span.
  for (const stmt of [...file.statements].reverse()) {
    if (!ts.isImportDeclaration(stmt) && !ts.isExportDeclaration(stmt)) continue;
    const specifier = stmt.moduleSpecifier;
    if (!specifier || isBuiltin(specifier.text)) continue;
    if (!/^\.{1,2}\//.test(specifier.text)) {
      throw new Error(`Unexpected external import "${specifier.text}" in ${rel}`);
    }
    const target = path.posix.join(dir, specifier.text);
    pending.add(target);
    if (SHARED_PATHS.has(target)) {
      const from = path.posix.dirname(SHARED_PATHS.get(rel) || rel);
      const specifierPath = path.posix.relative(from, SHARED_PATHS.get(target));
      const replacement = /^\.{1,2}\//.test(specifierPath) ? specifierPath : `./${specifierPath}`;
      source = source.slice(0, specifier.getStart(file) + 1) + replacement + source.slice(specifier.end - 1);
    }
  }
  return Buffer.from(source);
}

function collectRuntimeFiles(repoRoot, trackedFiles) {
  const pending = new Set([...ENTRY_SEEDS, ...EXTRA_FILES]);
  // Keep rejecting links in asset directories, even untracked ones. Only
  // require the schemas above and the catalogs registered in the manifest.
  for (const dir of ['archify/locales', `${analysis}/schemas`]) {
    const absDir = path.join(repoRoot, dir);
    if (!assertNotSymlinkInsideRoot(repoRoot, absDir, dir).isDirectory()) {
      throw new Error(`Required action runtime directory is missing: ${dir}`);
    }
    for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) throw new Error(`Refusing to bundle symlinked runtime path: ${dir}/${entry.name}`);
    }
  }

  const files = new Map();
  for (const rel of pending) {
    const abs = path.join(repoRoot, rel);
    const stat = assertNotSymlinkInsideRoot(repoRoot, abs, rel);
    if (!stat.isFile() || isExcludedRelative(rel) || !trackedFiles.has(rel)) {
      throw new Error(`Expected a tracked action runtime file: ${rel}`);
    }
    let data = fs.readFileSync(abs);
    if (rel.endsWith('.mjs')) {
      data = traceModule(rel, actionSource(rel, data.toString('utf8')), pending);
    } else if (STRIPPED_MANIFESTS.has(rel)) {
      data = cleanManifest(data);
    } else if (rel === localeManifest) {
      for (const { file } of JSON.parse(data).catalogs) {
        if (!/^[A-Za-z0-9][A-Za-z0-9._-]*\.json$/.test(file)) throw new Error(`Invalid locale catalog path: ${file}`);
        pending.add(`archify/locales/${file}`);
      }
    }
    const dest = SHARED_PATHS.get(rel) || rel;
    if (files.has(dest)) throw new Error(`Duplicate mirror path: ${dest}`);
    const isExecutable = (stat.mode & 0o111) !== 0 && data.subarray(0, 2).toString('utf8') === '#!';
    files.set(dest, { data, mode: isExecutable ? 0o755 : 0o644 });
  }
  return files;
}

function buildRootActionYml(repoRoot, trackedFiles) {
  const relPath = 'integrations/github-action/action.yml';
  const sourcePath = path.join(repoRoot, relPath);
  const stat = assertNotSymlinkInsideRoot(repoRoot, sourcePath, relPath);
  if (!stat || !stat.isFile()) {
    throw new Error(`Required action metadata file is missing: ${relPath}`);
  }
  if (!trackedFiles.has(relPath)) {
    throw new Error(`Required action metadata file is not tracked in Git: ${relPath}`);
  }
  const content = fs.readFileSync(sourcePath, 'utf8');
  const matches = content.split(SOURCE_ACTION_RUN_LINE).length - 1;
  if (matches !== 1) {
    throw new Error(
      `Expected exactly one "${SOURCE_ACTION_RUN_LINE.trim()}" line in integrations/github-action/action.yml (found ${matches}).`,
    );
  }
  return content.replace(SOURCE_ACTION_RUN_LINE, MIRROR_ACTION_RUN_LINE);
}

function buildMirrorReadme() {
  return `# archify-action

Official GitHub Action for [tt-a1i/archify](https://github.com/tt-a1i/archify) ([archify.si](https://archify.si)).

Compare Architecture JSON snapshots, run offline static Code Analysis (\`ts\`, \`py\`, \`java\`, \`kotlin\`), and optionally fail pull requests on architectural drift with \`fail-on-drift\`.

> **Docs & live guide:** [https://archify.si/pr-diff-ci-drift](https://archify.si/pr-diff-ci-drift)
>
> **Note:** There is no official \`archify-pr-action\` repository. Use this repository (\`tt-a1i/archify-action\`) or \`tt-a1i/archify/integrations/github-action\`.

## Quick start

\`\`\`yaml
name: Architecture diff
on: pull_request
permissions:
  contents: read
  pull-requests: write

jobs:
  archify:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
        with:
          fetch-depth: 0
          persist-credentials: false
      - uses: actions/setup-node@v6
        with:
          node-version: 22
          package-manager-cache: false
      - uses: tt-a1i/archify-action@v1
        with:
          mode: auto
          diagram-path: docs/architecture.json
          analysis-path: src
          language: ts
          fail-on-drift: 'true'
          github-token: \${{ github.token }}
\`\`\`

For production workflows, pin a reviewed full commit SHA instead of a floating tag.

## Key inputs

| Input | Default | Description |
| --- | --- | --- |
| \`mode\` | \`auto\` | \`auto\`, \`compare\`, or \`code-analysis\` |
| \`diagram-path\` | unset | Tracked Architecture JSON path in Git |
| \`base-diagram\`, \`head-diagram\` | unset | Pair of workspace-relative Architecture JSON files |
| \`analysis-path\` | unset (or \`.\` in \`code-analysis\`) | Source directory to analyze |
| \`language\` | \`ts\` | \`ts\` (JS/TS), \`py\`, \`java\`, or \`kotlin\` |
| \`preset\` | \`classic\` | \`classic\`, \`signal-flow\`, \`blueprint\`, \`editorial\`, \`sketch\`, \`pastel\`, \`playbook\`, \`notebook\` |
| \`theme\` | \`both\` | \`light\`, \`dark\`, or \`both\` |
| \`fail-on-drift\` | \`false\` | Fail after reporting regressions or undeclared dependencies |
| \`comment-pr\` | \`true\` | Create or update a sticky PR comment |
| \`github-token\` | unset | Pass \`\${{ github.token }}\` for same-repo PR comments |

Full documentation: [https://archify.si/pr-diff-ci-drift](https://archify.si/pr-diff-ci-drift) · [https://github.com/tt-a1i/archify](https://github.com/tt-a1i/archify)

## License

Apache-2.0 (see [LICENSE](LICENSE), [NOTICE](NOTICE), and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md); embedded \`code-analysis\` module is MIT-licensed).

---

*Generated from [tt-a1i/archify](https://github.com/tt-a1i/archify) by \`scripts/build-action-mirror.mjs\`.*
`;
}

function cleanManifest(content) {
  const manifest = JSON.parse(content.toString('utf8'));
  delete manifest.bin;
  delete manifest.scripts;
  delete manifest.devDependencies;
  delete manifest.overrides;
  return Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
}

function ensureEmptyOutputDir(outDir) {
  if (!fs.existsSync(outDir)) {
    fs.mkdirSync(outDir, { recursive: true });
    return;
  }
  const stat = fs.lstatSync(outDir);
  if (!stat.isDirectory() || stat.isSymbolicLink()) {
    throw new Error(`Output path must be a directory: ${outDir}`);
  }
  const entries = fs.readdirSync(outDir);
  if (entries.length > 0) {
    throw new Error(`Output directory must be empty: ${outDir}`);
  }
}

export function buildActionMirror({ repoRoot = defaultRepoRoot, outDir }) {
  if (!outDir) {
    throw new Error('Missing required --out <dir> argument.');
  }
  const resolvedRoot = fs.realpathSync(path.resolve(repoRoot));
  const resolvedOut = path.resolve(outDir);
  if (sameLocation(resolvedRoot, resolvedOut).status === 'match') {
    throw new Error('Refusing to write action mirror directly into the repository root.');
  }
  ensureEmptyOutputDir(resolvedOut);
  if (sameEntry(resolvedRoot, resolvedOut).status === 'match') {
    throw new Error('Refusing to write action mirror directly into the repository root.');
  }

  const trackedFiles = readTrackedFiles(resolvedRoot);
  const files = collectRuntimeFiles(resolvedRoot, trackedFiles);
  let totalBytes = 0;
  let fileCount = 0;

  const writeFile = (relPath, data, mode = 0o644) => {
    const dest = path.join(resolvedOut, ...relPath.split('/'));
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, data, { mode });
    fs.chmodSync(dest, mode);
    totalBytes += data.length;
    fileCount += 1;
  };

  for (const [rel, { data, mode }] of files) writeFile(rel, data, mode);

  writeFile('action.yml', Buffer.from(buildRootActionYml(resolvedRoot, trackedFiles), 'utf8'), 0o644);
  writeFile('README.md', Buffer.from(buildMirrorReadme(), 'utf8'), 0o644);

  return { outDir: resolvedOut, fileCount, totalBytes };
}

function parseCliArgs(argv) {
  let outDir = null;
  let repoRoot = defaultRepoRoot;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--out' && argv[i + 1]) {
      outDir = argv[i + 1];
      i += 1;
    } else if (arg === '--root' && argv[i + 1]) {
      repoRoot = argv[i + 1];
      i += 1;
    } else if (arg === '--help' || arg === '-h') {
      return { help: true };
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return { outDir, repoRoot, help: false };
}

function isMain() {
  if (!process.argv[1]) return false;
  try {
    return sameEntry(process.argv[1], fileURLToPath(import.meta.url)).status === 'match';
  } catch {
    return false;
  }
}

if (isMain()) {
  try {
    const args = parseCliArgs(process.argv.slice(2));
    if (args.help) {
      process.stdout.write('Usage: node scripts/build-action-mirror.mjs --out <dir> [--root <repoRoot>]\n');
      process.exit(0);
    }
    const summary = buildActionMirror(args);
    process.stdout.write(`${JSON.stringify(summary)}\n`);
  } catch (error) {
    process.stderr.write(`build-action-mirror: ${error.message}\n`);
    process.exitCode = 1;
  }
}
