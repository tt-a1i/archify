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
  'archify/shared/vendor/README.md',
  'archify/shared/vendor/parse5-LICENSE.txt',
  'archify/shared/vendor/entities-LICENSE.txt',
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

// These complete modules are authored against their installed paths. Resolve
// their imports from the destination, just like every other runtime module.
const MIRROR_MODULES = new Map([
  ['archify/bin/archify.mjs', 'integrations/github-action/mirror/archify.mjs'],
  [`${analysis}/extract/index.mjs`, 'integrations/github-action/mirror/adapters.mjs'],
  [`${analysis}/lib/external.mjs`, 'integrations/github-action/mirror/external.mjs'],
  [`${analysis}/overlay/atlas-view.mjs`, 'integrations/github-action/mirror/atlas-view.mjs'],
  ['archify/renderers/shared/check-html.mjs', 'integrations/github-action/mirror/check-html.mjs'],
  ['archify/renderers/shared/generated-validators.mjs', 'integrations/github-action/mirror/generated-validators.mjs'],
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
  for (const stmt of file.statements) {
    if (!ts.isImportDeclaration(stmt) && !ts.isExportDeclaration(stmt)) continue;
    const specifier = stmt.moduleSpecifier;
    if (!specifier || isBuiltin(specifier.text)) continue;
    if (!/^\.{1,2}\//.test(specifier.text)) {
      throw new Error(`Unexpected external import "${specifier.text}" in ${rel}`);
    }
    pending.add(path.posix.join(dir, specifier.text));
  }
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
    const source = MIRROR_MODULES.get(rel) ?? rel;
    const abs = path.join(repoRoot, source);
    const stat = assertNotSymlinkInsideRoot(repoRoot, abs, source);
    if (!stat.isFile() || isExcludedRelative(source) || !trackedFiles.has(source)) {
      throw new Error(`Expected a tracked action runtime file: ${source}`);
    }
    let data = fs.readFileSync(abs);
    if (rel.endsWith('.mjs')) {
      traceModule(rel, data.toString('utf8'), pending);
    } else if (STRIPPED_MANIFESTS.has(rel)) {
      data = cleanManifest(data);
    } else if (rel === localeManifest) {
      for (const { file } of JSON.parse(data).catalogs) {
        if (!/^[A-Za-z0-9][A-Za-z0-9._-]*\.json$/.test(file)) throw new Error(`Invalid locale catalog path: ${file}`);
        pending.add(`archify/locales/${file}`);
      }
    }
    const isExecutable = (stat.mode & 0o111) !== 0 && data.subarray(0, 2).toString('utf8') === '#!';
    files.set(rel, { data, mode: isExecutable ? 0o755 : 0o644 });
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
| \`publish-pr-artifacts\` | \`auto\` | Publish lightweight zero-source Delta HTML to GitHub PR Artifacts on same-repo PRs with changes (\`auto\`, \`true\`, or \`false\`; fail-open) |
| \`github-token\` | unset | Pass \`\${{ github.token }}\` for same-repo PR comments and PR Artifacts |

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
