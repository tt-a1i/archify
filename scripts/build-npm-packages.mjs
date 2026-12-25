#!/usr/bin/env node
/**
 * Build deterministic, publish-ready npm package directories for:
 *   - `@tt-a1i/archify`     (official CLI)
 *   - `@tt-a1i/archify-mcp` (official standalone stdio MCP server)
 *
 * Uses Git's tracked-file inventory (`git ls-files -z --cached --stage`),
 * rejects symlinks and path escapes, strips development-only files, and
 * enforces license, notice, and MCP registry (`server.json`) consistency.
 *
 * Usage:
 *   node scripts/build-npm-packages.mjs --out <dir> [--root <repoRoot>]
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DRAFT_EXAMPLE_PATHS } from '../archify/bin/cli/draft-guide.mjs';
import { sameEntry, sameLocation } from '../archify/renderers/shared/path-semantics.mjs';
import { parseSemver } from '../archify/scripts/update-contract.mjs';
import { assertThirdPartyNotices } from './third-party-notices-contract.mjs';

const defaultRepoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const REPOSITORY_URL = 'git+https://github.com/tt-a1i/archify.git';
const HOMEPAGE_URL = 'https://archify.si';
const BUGS_URL = 'https://github.com/tt-a1i/archify/issues';
const EXPECTED_MCP_PACKAGE = '@tt-a1i/archify-mcp';
const EXPECTED_CLI_PACKAGE = '@tt-a1i/archify';

const ROOT_LEGAL_FILES = Object.freeze([
  'LICENSE',
  'LICENSE-MIT',
  'NOTICE',
  'THIRD_PARTY_NOTICES.md',
]);

const EXCLUDED_SEGMENTS = new Set([
  '.DS_Store',
  '.git',
  '.hive',
  '.workbuddy',
  'node_modules',
  'test',
  'website',
]);

const DRAFT_EXAMPLE_SET = new Set(DRAFT_EXAMPLE_PATHS);

// Runtime-only packages (MCP) exclude bundled CLI demo specs (other than the 10 native
// draft template specimens required by `archify_get_template`) and code-analysis docs.
// The CLI package keeps tracked JSON inputs under examples/ (required by doctor, demo, examples,
// and guide --draft) and modules/code-analysis/docs/ (returned by `code-analysis task --question`,
// linked from SKILL.md / delivery-contract.md, and closed over internal doc links).

const EXCLUDED_TRACKED_FILES = new Set([
  'archify/package.json',
  'archify/package-lock.json',
  'archify/scripts/generate-brand-marks.mjs',
  'archify/scripts/generate-validators.mjs',
  'archify/modules/code-analysis/.gitattributes',
  'archify/modules/code-analysis/.gitignore',
  'archify/modules/code-analysis/scripts/build-python.mjs',
  'archify/modules/code-analysis/scripts/build-vendor.mjs',
]);

const STRIPPED_SUB_MANIFESTS = new Set([
  'archify/modules/code-analysis/package.json',
]);

const REQUIRED_RUNTIME_FILES = Object.freeze([
  'archify/bin/archify.mjs',
  'archify/bin/cli/dispatch.mjs',
  'archify/mcp/server.mjs',
  'archify/assets/template.html',
  'archify/assets/JetBrainsMono-OFL.txt',
  'archify/renderers/shared/generated-validators.mjs',
  'archify/renderers/shared/path-semantics.mjs',
  'archify/renderers/shared/output-path.mjs',
  'archify/renderers/shared/atomic-output.mjs',
  'archify/renderers/shared/portable-path.mjs',
  'archify/renderers/shared/sidecar-path.mjs',
  'archify/modules/code-analysis/package.json',
  'archify/modules/code-analysis/vendor/LICENSES.txt',
  ...DRAFT_EXAMPLE_PATHS.map((rel) => `archify/${rel}`),
]);

const MCP_BIN_SHIM = `#!/usr/bin/env node
import { startMcpServer } from '../mcp/server.mjs';

await startMcpServer();
`;

function toPosix(relPath) {
  return relPath.split(path.sep).join('/');
}

function isInsideRoot(repoRoot, absPath) {
  const rel = path.relative(repoRoot, absPath);
  // path-contract-allow: lexical-capability -- Checks relative traversal after realpath resolution.
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function decodeUtf8Strict(buffer, label) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    throw new Error(`${label} must be valid UTF-8.`);
  }
}

function assertGitWorktree(repoRoot) {
  let inside;
  try {
    inside = execFileSync('git', ['-C', repoRoot, 'rev-parse', '--is-inside-work-tree'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch (error) {
    throw new Error(`Unable to verify Git worktree for ${repoRoot}: ${error.message}`);
  }
  if (inside !== 'true') {
    throw new Error(`Source root must be a Git worktree: ${repoRoot}`);
  }
}

function requireTrackedFile(repoRoot, entryName) {
  try {
    execFileSync('git', ['-C', repoRoot, 'ls-files', '--error-unmatch', '--', entryName], {
      stdio: ['ignore', 'ignore', 'ignore'],
    });
  } catch {
    throw new Error(`Required repository input is not tracked in Git: ${entryName}`);
  }
}

function readTrackedArchifyEntries(repoRoot) {
  const raw = execFileSync('git', ['-C', repoRoot, 'ls-files', '-z', '--cached', '--stage', '--', 'archify'], {
    encoding: 'buffer',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const records = decodeUtf8Strict(raw, 'Git tracked inventory').split('\0').filter(Boolean);
  return records.map((record) => {
    const tab = record.indexOf('\t');
    const metadata = tab === -1 ? [] : record.slice(0, tab).split(' ');
    const entry = tab === -1 ? '' : toPosix(record.slice(tab + 1));
    // path-contract-allow: git-path -- Git ls-files emits repository-relative POSIX paths.
    if (metadata.length !== 3 || !entry.startsWith('archify/')) {
      throw new Error(`Invalid Git index record: ${JSON.stringify(record)}`);
    }
    const [mode, , stage] = metadata;
    if (stage !== '0') {
      throw new Error(`Refusing to package unmerged Git index entry (stage ${stage}): ${entry}`);
    }
    return { mode, entry };
  });
}

function classifyEntry(entry) {
  if (EXCLUDED_TRACKED_FILES.has(entry)) return 'exclude';
  const inside = entry.slice('archify/'.length);
  const parts = inside.split('/');
  if (parts.some((part) => EXCLUDED_SEGMENTS.has(part) || part.startsWith('.validator-check-'))) {
    return 'exclude';
  }
  // Exclude TypeScript sources and raw upstream snapshots under extract/py (keep license & provenance).
  if (parts[0] === 'modules' && parts[1] === 'code-analysis' && parts[2] === 'extract' && parts[3] === 'py') {
    if (parts.length === 5 && (parts[4] === 'tsconfig.json' || parts[4].endsWith('.ts'))) return 'exclude';
    if (parts[4] === 'upstream') {
      return parts.length === 6 && (parts[5] === 'LICENSE.txt' || parts[5] === 'UPSTREAM.json')
        ? 'shared'
        : 'exclude';
    }
  }
  if (parts[0] === 'examples') {
    if (DRAFT_EXAMPLE_SET.has(inside)) return 'shared';
    return inside.endsWith('.json') ? 'cli-only' : 'exclude';
  }
  if (parts[0] === 'modules' && parts[1] === 'code-analysis' && parts[2] === 'docs') {
    return 'cli-only';
  }
  if (parts.includes('docs')) return 'exclude';
  return 'shared';
}

function readVerifiedRegularFile(repoRoot, entry) {
  const parts = entry.split('/');
  let current = repoRoot;
  for (let i = 0; i < parts.length; i += 1) {
    current = path.join(current, parts[i]);
    let lstat;
    try {
      lstat = fs.lstatSync(current);
    } catch {
      throw new Error(`Required tracked input is missing or unreadable: ${entry}`);
    }
    const isLeaf = i === parts.length - 1;
    if (lstat.isSymbolicLink()) {
      throw new Error(`Refusing to bundle symlinked path: ${entry}`);
    }
    if (!isLeaf && !lstat.isDirectory()) {
      throw new Error(`Non-directory ancestor encountered for tracked input: ${entry}`);
    }
    if (isLeaf && !lstat.isFile()) {
      throw new Error(`Tracked input is not a regular file: ${entry}`);
    }
  }
  const real = fs.realpathSync(current);
  if (!isInsideRoot(repoRoot, real)) {
    throw new Error(`Refusing to bundle path resolving outside repository root: ${entry}`);
  }
  return fs.readFileSync(current);
}

function stripSubManifest(buffer) {
  const manifest = JSON.parse(buffer.toString('utf8'));
  delete manifest.scripts;
  delete manifest.devDependencies;
  return Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
}

function topLevelFilesList(entryNames) {
  const top = new Set();
  for (const name of entryNames) {
    const slash = name.indexOf('/');
    top.add(slash === -1 ? name : name.slice(0, slash));
  }
  return [...top].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

function buildCliManifest(version, stagedEntries) {
  return {
    name: EXPECTED_CLI_PACKAGE,
    version,
    type: 'module',
    description: 'Zero-dependency local diagram renderer, Excalidraw/SVG/PPTX exporter, architecture diff, and static code analysis CLI.',
    license: 'Apache-2.0',
    homepage: HOMEPAGE_URL,
    repository: {
      type: 'git',
      url: REPOSITORY_URL,
    },
    bugs: {
      url: BUGS_URL,
    },
    author: 'tt-a1i',
    bin: {
      archify: 'bin/archify.mjs',
    },
    engines: {
      node: '>=18',
    },
    keywords: [
      'archify',
      'ai-agent',
      'architecture-diagram',
      'claude-code',
      'codex',
      'cursor',
      'mermaid-alternative',
      'excalidraw',
      'pptx',
      'svg',
      'diagram-as-code',
      'code-analysis',
      'mcp',
    ],
    files: topLevelFilesList(stagedEntries),
    publishConfig: {
      access: 'public',
    },
  };
}

function buildMcpManifest(version, mcpName, stagedEntries) {
  return {
    name: EXPECTED_MCP_PACKAGE,
    version,
    mcpName,
    type: 'module',
    description: 'Official zero-dependency stdio MCP server for Archify: validate, render, Excalidraw/SVG/PPTX export, diff, and local code analysis.',
    license: 'Apache-2.0',
    homepage: HOMEPAGE_URL,
    repository: {
      type: 'git',
      url: REPOSITORY_URL,
    },
    bugs: {
      url: BUGS_URL,
    },
    author: 'tt-a1i',
    bin: {
      'archify-mcp': 'bin/archify-mcp.mjs',
    },
    engines: {
      node: '>=18',
    },
    keywords: [
      'archify',
      'mcp',
      'mcp-server',
      'model-context-protocol',
      'ai-agent',
      'architecture-diagram',
      'claude-code',
      'codex',
      'cursor',
      'mermaid-alternative',
      'excalidraw',
      'pptx',
      'code-analysis',
    ],
    files: topLevelFilesList(stagedEntries),
    publishConfig: {
      access: 'public',
    },
  };
}

function buildCliReadme(version) {
  return `# @tt-a1i/archify

Official CLI package for [Archify](https://archify.si) (\`v${version}\`) — zero-runtime-dependency diagram rendering, Excalidraw/SVG/PPTX export, architecture diff, and offline static code analysis.

> **Package notice:** Use the scoped package \`@tt-a1i/archify\`. Unscoped \`archify\` and \`archify-cli\` on npm are unrelated third-party packages.

## Quick Start

\`\`\`bash
npx @tt-a1i/archify --help
npx @tt-a1i/archify validate architecture diagram.json --json
npx @tt-a1i/archify render architecture diagram.json out.html
npx @tt-a1i/archify export-excalidraw architecture diagram.json out.excalidraw
npx @tt-a1i/archify code-analysis check . --json
\`\`\`

Or install globally:

\`\`\`bash
npm install -g @tt-a1i/archify
archify --help
\`\`\`

For MCP clients (Claude Code, Codex, Cursor), use [\`@tt-a1i/archify-mcp\`](https://www.npmjs.com/package/@tt-a1i/archify-mcp) or run \`archify mcp\`.

## Documentation & Links

- Website: https://archify.si
- MCP guide: https://github.com/tt-a1i/archify/blob/main/docs/mcp.md
- Source repository: https://github.com/tt-a1i/archify
- Issues: https://github.com/tt-a1i/archify/issues

## License

Apache-2.0 (see \`LICENSE\`, \`NOTICE\`, and \`THIRD_PARTY_NOTICES.md\`; the bundled \`code-analysis\` module is MIT-licensed).
`;
}

function buildMcpReadme(version, mcpName) {
  return `# @tt-a1i/archify-mcp

Official standalone stdio MCP server for [Archify](https://archify.si) (\`v${version}\`, Registry ID \`${mcpName}\`).

Zero extra runtime dependencies (Node.js \`>=18\`), offline-first, and exposes Archify's deterministic validate, render, Excalidraw/SVG/PPTX export, diff, and static code analysis tools over Model Context Protocol (\`2025-03-26\` and \`2024-11-05\`).

> **Package notice:** Use the scoped package \`@tt-a1i/archify-mcp\`. Unscoped \`archify\` and \`archify-cli\` on npm are unrelated third-party packages.

## Client Configuration

### Claude Code / Cursor (\`.mcp.json\` or \`.cursor/mcp.json\`)

\`\`\`json
{
  "mcpServers": {
    "archify": {
      "command": "npx",
      "args": ["-y", "@tt-a1i/archify-mcp"]
    }
  }
}
\`\`\`

### Codex CLI (\`~/.codex/config.toml\`)

\`\`\`toml
[mcp_servers.archify]
command = "npx"
args = ["-y", "@tt-a1i/archify-mcp"]
\`\`\`

## Exposed Tools

- \`archify_get_template\` — Return a valid starting JSON specimen, text budgets, and authoring tips
- \`archify_validate\` — Validate diagram JSON against schemas and layout checks
- \`archify_render\` — Render standalone interactive HTML (and optional SVG for native types)
- \`archify_finalize\` — Run the full verified delivery pipeline and return the JSON receipt
- \`archify_export_excalidraw\` — Export diagram JSON or HTML to editable \`.excalidraw\`
- \`archify_code_analysis\` — Run local static analysis (\`ts\`/\`py\`/\`go\`/\`java\`/\`kotlin\`/\`rust\`/\`c\`/\`cpp\`)
- \`archify_story_pptx\` — Export Story/choreography or brief/plan JSON to editable \`.pptx\`
- \`archify_compare\` — Compare two architecture snapshots and render interactive HTML diff

## Documentation & Links

- Website: https://archify.si
- MCP documentation: https://github.com/tt-a1i/archify/blob/main/docs/mcp.md
- Source repository: https://github.com/tt-a1i/archify
- Issues: https://github.com/tt-a1i/archify/issues

## License

Apache-2.0 (see \`LICENSE\`, \`NOTICE\`, and \`THIRD_PARTY_NOTICES.md\`; the bundled \`code-analysis\` module is MIT-licensed).
`;
}

function ensureEmptyOutputDir(outDir) {
  if (!fs.existsSync(outDir)) {
    fs.mkdirSync(outDir, { recursive: true });
    return;
  }
  const stat = fs.lstatSync(outDir);
  if (!stat.isDirectory() || stat.isSymbolicLink()) {
    throw new Error(`Output path must be a non-symlink directory: ${outDir}`);
  }
  if (fs.readdirSync(outDir).length > 0) {
    throw new Error(`Output directory must be empty: ${outDir}`);
  }
}

function writePackageTree(targetDir, fileMap) {
  fs.mkdirSync(targetDir, { recursive: true });
  let fileCount = 0;
  let totalBytes = 0;
  const sortedNames = [...fileMap.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  for (const name of sortedNames) {
    const { data, mode } = fileMap.get(name);
    const dest = path.join(targetDir, ...name.split('/'));
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, data, { mode });
    fs.chmodSync(dest, mode);
    fileCount += 1;
    totalBytes += data.length;
  }
  return { dir: targetDir, fileCount, totalBytes };
}

export function buildNpmPackages({ repoRoot = defaultRepoRoot, outDir }) {
  if (!outDir) {
    throw new Error('Missing required --out <dir> argument.');
  }
  const resolvedRoot = fs.realpathSync(path.resolve(repoRoot));
  const resolvedOut = path.resolve(outDir);
  if (sameLocation(resolvedRoot, resolvedOut).status === 'match') {
    throw new Error('Refusing to write npm packages directly into the repository root.');
  }
  ensureEmptyOutputDir(resolvedOut);
  if (sameEntry(resolvedRoot, resolvedOut).status === 'match') {
    throw new Error('Refusing to write npm packages directly into the repository root.');
  }

  assertGitWorktree(resolvedRoot);

  // Read and verify source manifests & legal files before staging anything.
  requireTrackedFile(resolvedRoot, 'archify/package.json');
  const sourcePkg = JSON.parse(readVerifiedRegularFile(resolvedRoot, 'archify/package.json').toString('utf8'));
  const version = typeof sourcePkg.version === 'string' ? sourcePkg.version.trim() : '';
  try {
    parseSemver(version);
  } catch {
    throw new Error(`archify/package.json must contain a valid SemVer version string, found ${JSON.stringify(sourcePkg.version)}.`);
  }
  if (sourcePkg.license !== 'Apache-2.0') {
    throw new Error(`Expected archify/package.json license to be "Apache-2.0", found ${JSON.stringify(sourcePkg.license)}.`);
  }

  requireTrackedFile(resolvedRoot, 'server.json');
  const serverJson = JSON.parse(readVerifiedRegularFile(resolvedRoot, 'server.json').toString('utf8'));
  const mcpName = typeof serverJson.name === 'string' ? serverJson.name.trim() : '';
  if (!mcpName) {
    throw new Error('server.json is missing a valid "name" field.');
  }
  if (serverJson.version !== version) {
    throw new Error(`server.json version (${serverJson.version}) must match archify/package.json version (${version}).`);
  }
  const npmRegistryEntry = Array.isArray(serverJson.packages)
    ? serverJson.packages.find((pkg) => pkg?.registryType === 'npm' && pkg?.identifier === EXPECTED_MCP_PACKAGE)
    : null;
  if (!npmRegistryEntry) {
    throw new Error(`server.json must declare npm package "${EXPECTED_MCP_PACKAGE}".`);
  }
  if (npmRegistryEntry.version !== version) {
    throw new Error(`server.json package version (${npmRegistryEntry.version}) must match archify/package.json version (${version}).`);
  }

  const rootLegal = new Map();
  for (const name of ROOT_LEGAL_FILES) {
    requireTrackedFile(resolvedRoot, name);
    rootLegal.set(name, readVerifiedRegularFile(resolvedRoot, name));
  }

  const trackedEntries = readTrackedArchifyEntries(resolvedRoot);
  const trackedSet = new Set(trackedEntries.map((item) => item.entry));
  for (const req of REQUIRED_RUNTIME_FILES) {
    if (!trackedSet.has(req)) {
      throw new Error(`Required runtime file is not tracked in Git: ${req}`);
    }
  }

  const sharedRuntimeFiles = new Map();
  const cliOnlyFiles = new Map();
  let embeddedFonts = false;
  for (const { mode, entry } of trackedEntries) {
    const scope = classifyEntry(entry);
    if (scope === 'exclude') continue;
    if (mode !== '100644' && mode !== '100755') {
      throw new Error(`Unsupported Git file mode ${mode} for tracked entry: ${entry}`);
    }
    let data = readVerifiedRegularFile(resolvedRoot, entry);
    const relativeInside = entry.slice('archify/'.length);

    if (ROOT_LEGAL_FILES.includes(relativeInside)) {
      if (!data.equals(rootLegal.get(relativeInside))) {
        throw new Error(`${entry} must byte-match repository ${relativeInside}.`);
      }
      // Legal files are copied once from rootLegal below so both packages share identical bytes.
      continue;
    }
    if (STRIPPED_SUB_MANIFESTS.has(entry)) {
      data = stripSubManifest(data);
    }
    if (data.includes('data:font/woff2')) embeddedFonts = true;
    const isExecutable = mode === '100755' || relativeInside === 'bin/archify.mjs';
    const fileRecord = { data, mode: isExecutable ? 0o755 : 0o644 };
    if (scope === 'cli-only') cliOnlyFiles.set(relativeInside, fileRecord);
    else sharedRuntimeFiles.set(relativeInside, fileRecord);
  }

  const noticesText = rootLegal.get('THIRD_PARTY_NOTICES.md').toString('utf8');
  assertThirdPartyNotices(noticesText, 'THIRD_PARTY_NOTICES.md', { embeddedFonts });

  // Assemble @tt-a1i/archify file map (includes CLI-required examples/*.json & workflow docs).
  const cliFiles = new Map([...sharedRuntimeFiles, ...cliOnlyFiles]);
  for (const name of ROOT_LEGAL_FILES) {
    cliFiles.set(name, { data: rootLegal.get(name), mode: 0o644 });
  }
  cliFiles.set('README.md', { data: Buffer.from(buildCliReadme(version), 'utf8'), mode: 0o644 });
  const cliManifest = buildCliManifest(version, [...cliFiles.keys(), 'package.json']);
  cliFiles.set('package.json', { data: Buffer.from(`${JSON.stringify(cliManifest, null, 2)}\n`, 'utf8'), mode: 0o644 });

  // Assemble @tt-a1i/archify-mcp file map (self-contained so `npx -y @tt-a1i/archify-mcp` works standalone).
  const mcpFiles = new Map(sharedRuntimeFiles);
  mcpFiles.set('bin/archify-mcp.mjs', { data: Buffer.from(MCP_BIN_SHIM, 'utf8'), mode: 0o755 });
  for (const name of ROOT_LEGAL_FILES) {
    mcpFiles.set(name, { data: rootLegal.get(name), mode: 0o644 });
  }
  mcpFiles.set('README.md', { data: Buffer.from(buildMcpReadme(version, mcpName), 'utf8'), mode: 0o644 });
  const mcpManifest = buildMcpManifest(version, mcpName, [...mcpFiles.keys(), 'package.json']);
  mcpFiles.set('package.json', { data: Buffer.from(`${JSON.stringify(mcpManifest, null, 2)}\n`, 'utf8'), mode: 0o644 });

  const cliResult = writePackageTree(path.join(resolvedOut, 'archify'), cliFiles);
  const mcpResult = writePackageTree(path.join(resolvedOut, 'archify-mcp'), mcpFiles);

  return {
    outDir: resolvedOut,
    version,
    packages: {
      archify: { ...cliResult, name: cliManifest.name, version: cliManifest.version },
      archifyMcp: { ...mcpResult, name: mcpManifest.name, version: mcpManifest.version, mcpName: mcpManifest.mcpName },
    },
  };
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
      process.stdout.write('Usage: node scripts/build-npm-packages.mjs --out <dir> [--root <repoRoot>]\n');
      process.exit(0);
    }
    const summary = buildNpmPackages(args);
    process.stdout.write(`${JSON.stringify(summary)}\n`);
  } catch (error) {
    process.stderr.write(`build-npm-packages: ${error.message}\n`);
    process.exitCode = 1;
  }
}
