#!/usr/bin/env node
/**
 * Build a standalone, GitHub Marketplace-ready mirror of `archify-action`.
 *
 * Preserves the exact repository-relative layout under `integrations/github-action/`
 * and `archify/` so every cross-directory import (`../../archify/...`,
 * `../../../archify/...`) resolves without patching runtime source files.
 *
 * Usage:
 *   node scripts/build-action-mirror.mjs --out <dir> [--root <repoRoot>]
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sameEntry, sameLocation } from '../archify/renderers/shared/path-semantics.mjs';

const defaultRepoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const ENTRY_SEEDS = Object.freeze([
  'integrations/github-action/run.mjs',
  'integrations/github-action/lib/engines.mjs',
  'integrations/github-action/lib/github.mjs',
  'integrations/github-action/lib/inputs.mjs',
  'integrations/github-action/lib/report.mjs',
  'integrations/github-action/lib/snapshots.mjs',
  'archify/bin/archify.mjs',
  'archify/bin/cli/dispatch.mjs',
  'archify/renderers/architecture/render-architecture.mjs',
  'archify/scripts/check-render-output.mjs',
  'archify/modules/code-analysis/bin/prepare.mjs',
  'archify/modules/code-analysis/bin/analyze-run.mjs',
  'archify/modules/code-analysis/extract/ts/index.mjs',
  'archify/modules/code-analysis/extract/py/index.mjs',
  'archify/modules/code-analysis/extract/java/index.mjs',
  'archify/modules/code-analysis/extract/kotlin/index.mjs',
]);

// Runtime assets loaded via dynamic path expressions (not visible to static import tracing),
// plus required license/notice files for Apache-2.0, MIT, OFL, Three.js, and vendored parsers.
const EXTRA_FILES = Object.freeze([
  'LICENSE',
  'LICENSE-MIT',
  'NOTICE',
  'THIRD_PARTY_NOTICES.md',
  'archify/LICENSE',
  'archify/LICENSE-MIT',
  'archify/NOTICE',
  'archify/THIRD_PARTY_NOTICES.md',
  'archify/package.json',
  'archify/assets/template.html',
  'archify/assets/JetBrainsMono-OFL.txt',
  'archify/brand-marks/catalog.json',
  'archify/modules/code-analysis/LICENSE',
  'archify/modules/code-analysis/NOTICE',
  'archify/modules/code-analysis/package.json',
  'archify/modules/code-analysis/config/defaults.json',
  'archify/modules/code-analysis/vendor/LICENSES.txt',
  'archify/modules/code-analysis/extract/java/SourceBindings.java',
  'archify/modules/code-analysis/extract/py/upstream/LICENSE.txt',
  'archify/modules/code-analysis/extract/py/upstream/UPSTREAM.json',
]);

const EXTRA_DIRS = Object.freeze([
  { dir: 'archify/locales', ext: /\.json$/ },
  { dir: 'archify/schemas', ext: /\.json$/ },
  { dir: 'archify/modules/code-analysis/schemas', ext: /\.json$/ },
  { dir: 'archify/modules/code-analysis/overlay/client', ext: /\.(js|css)$/ },
  { dir: 'archify/modules/code-analysis/overlay/vendor', ext: /\.(js|txt)$/ },
]);

const STRIPPED_MANIFESTS = new Set([
  'archify/package.json',
  'archify/modules/code-analysis/package.json',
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

const IMPORT_RE =
  /(?:^|[^\w$])(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"](\.{1,2}\/[^'"]+)['"]|import\s*\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)|require\s*\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g;
const URL_RE = /new\s+URL\s*\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*,\s*import\.meta\.url\s*\)/g;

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

function resolveModuleCandidate(absDir, specifier) {
  const base = path.resolve(absDir, specifier);
  const candidates = [
    base,
    `${base}.mjs`,
    `${base}.js`,
    `${base}.cjs`,
    path.join(base, 'index.mjs'),
    path.join(base, 'index.js'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return null;
}

function resolveUrlCandidate(absDir, specifier) {
  const candidate = path.resolve(absDir, specifier);
  if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
    return candidate;
  }
  return null;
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

function assertNotSymlinkInsideRoot(repoRoot, absPath, relLabel, required = false) {
  if (!isInsideRoot(repoRoot, absPath)) {
    if (required) {
      throw new Error(`Required action runtime path escapes repository root: ${relLabel}`);
    }
    return null;
  }
  let lstat;
  try {
    lstat = fs.lstatSync(absPath);
  } catch {
    if (required) {
      throw new Error(`Required action runtime path is missing: ${relLabel}`);
    }
    return null;
  }
  if (lstat.isSymbolicLink()) {
    throw new Error(`Refusing to bundle symlinked runtime path: ${relLabel}`);
  }
  const realPath = fs.realpathSync(absPath);
  if (!isInsideRoot(repoRoot, realPath)) {
    throw new Error(`Refusing to bundle runtime path resolving outside repository root: ${relLabel}`);
  }
  return lstat;
}

function collectRuntimeFiles(repoRoot, trackedFiles) {
  const collected = new Set();
  const visitedCode = new Set();
  const queue = [];

  const enqueue = (relPath, required = false) => {
    const normalized = toPosix(relPath);
    if (isExcludedRelative(normalized)) return;
    const absPath = path.join(repoRoot, normalized);
    const lstat = assertNotSymlinkInsideRoot(repoRoot, absPath, normalized, required);
    if (!lstat || !lstat.isFile()) {
      if (required) {
        throw new Error(`Required action runtime file is missing: ${normalized}`);
      }
      return;
    }
    if (!trackedFiles.has(normalized)) {
      if (required) {
        throw new Error(`Required action runtime file is not tracked in Git: ${normalized}`);
      }
      return;
    }
    if (!collected.has(normalized)) {
      collected.add(normalized);
      if (/\.(?:m?js|cjs)$/.test(normalized)) {
        queue.push(normalized);
      }
    }
  };

  for (const seed of ENTRY_SEEDS) enqueue(seed, true);
  for (const extra of EXTRA_FILES) enqueue(extra, true);

  for (const { dir, ext } of EXTRA_DIRS) {
    const absDir = path.join(repoRoot, dir);
    const dirStat = assertNotSymlinkInsideRoot(repoRoot, absDir, dir, true);
    if (!dirStat || !dirStat.isDirectory()) {
      throw new Error(`Required action runtime directory is missing: ${dir}`);
    }
    const entries = fs.readdirSync(absDir, { withFileTypes: true })
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      const rel = `${dir}/${entry.name}`;
      if (entry.isSymbolicLink()) {
        throw new Error(`Refusing to bundle symlinked runtime path: ${rel}`);
      }
      if (entry.isFile() && ext.test(entry.name)) {
        if (!trackedFiles.has(rel)) continue;
        enqueue(rel, true);
      }
    }
  }

  while (queue.length > 0) {
    const rel = queue.shift();
    if (visitedCode.has(rel)) continue;
    visitedCode.add(rel);
    // Vendored single-file bundles (TypeScript compiler, deps bundle) have no relative imports.
    if (/\/vendor\/(?:typescript|deps)\.cjs$/.test(rel)) continue;

    const abs = path.join(repoRoot, rel);
    const dir = path.dirname(abs);
    const source = fs.readFileSync(abs, 'utf8');

    for (const match of source.matchAll(IMPORT_RE)) {
      const specifier = match[1] || match[2] || match[3];
      const resolved = resolveModuleCandidate(dir, specifier);
      if (!resolved || !isInsideRoot(repoRoot, resolved)) {
        throw new Error(`Unresolved required runtime import "${specifier}" in ${rel}`);
      }
      enqueue(path.relative(repoRoot, resolved), true);
    }
    for (const match of source.matchAll(URL_RE)) {
      const specifier = match[1];
      const resolved = resolveUrlCandidate(dir, specifier);
      if (resolved && isInsideRoot(repoRoot, resolved)) {
        enqueue(path.relative(repoRoot, resolved), false);
      }
    }
  }

  return [...collected].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

function buildRootActionYml(repoRoot, trackedFiles) {
  const relPath = 'integrations/github-action/action.yml';
  const sourcePath = path.join(repoRoot, relPath);
  const stat = assertNotSymlinkInsideRoot(repoRoot, sourcePath, relPath, true);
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
  delete manifest.scripts;
  delete manifest.devDependencies;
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

  for (const relPath of files) {
    const src = path.join(resolvedRoot, relPath);
    const stat = fs.statSync(src);
    let data = fs.readFileSync(src);
    if (STRIPPED_MANIFESTS.has(relPath)) {
      data = cleanManifest(data);
    }
    const isExecutable = (stat.mode & 0o111) !== 0 && data.subarray(0, 2).toString('utf8') === '#!';
    writeFile(relPath, data, isExecutable ? 0o755 : 0o644);
  }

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
