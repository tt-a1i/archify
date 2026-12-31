import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { RELATIONSHIP_COLLECTIONS } from './diagram-semantics.mjs';
import { claimText } from './element-details.mjs';
import { NODE_COLLECTIONS } from './node-collections.mjs';
import { throwDiagnosticError, withDiagnosticRecordingSuppressed } from './diagnostics.mjs';
import { sameEntry } from './path-semantics.mjs';
import { parseRepositoryRemote, redactRepositoryRemote, repositorySourceHref, repositoryTreeHref } from './repository-location.mjs';

export const FULL_SHA_RE = /^[a-f0-9]{40}$/i;
const CONTROL_CHARACTER_RE = /[\u0000-\u001f\u007f]/;
const MAX_SOURCE_BYTES = 16 * 1024 * 1024;
const COMMENT_SYNTAX = [
  [/\.(?:[cm]?[jt]sx?|rs|go|c|h|cc|cpp|cxx|hpp|java|cs|kt|kts|swift|php|scala|dart|groovy|zig|proto|scss|less)$/i, { line: ['//'], block: ['/*', '*/'], strings: true }],
  [/\.css$/i, { line: [], block: ['/*', '*/'], strings: true }],
  [/\.(?:py|pyi|sh|bash|zsh|rb|pl|pm|r|ex|exs|ya?ml|toml|dockerfile|mk|cmake)$/i, { line: ['#'], strings: true }],
  [/^(?:Dockerfile(?:\.[^/]+)?|Makefile|GNUmakefile)$/i, { line: ['#'], strings: true }],
  [/\.sql$/i, { line: ['--'], block: ['/*', '*/'], strings: true }],
  [/\.(?:lua|hs)$/i, { line: ['--'], strings: true }],
  [/\.(?:html?|xml|svg|vue|svelte)$/i, { line: [], block: ['<!--', '-->'], strings: false }],
];

// One pass per pinned file. A range contains no code when the last code
// line at its end precedes its start. Unknown formats get no advisory.
function indexLines(sourcePath, content, classify) {
  const lines = sourceLines(content);
  const base = path.posix.basename(sourcePath);
  const syntax = classify && COMMENT_SYNTAX.find(([pattern]) => pattern.test(base))?.[1];
  if (!syntax) return { lines, commentOnly: () => false };
  const rust = /\.rs$/i.test(base);
  // Match a raw prefix at a token boundary, not an identifier or a literal suffix.
  const rawString = rust && /(?<![\p{ID_Continue}"'])[bc]?r(#*)"/uy;
  const javascript = /\.[cm]?[jt]sx?$/i.test(base);
  const [open, close] = syntax.block ?? [];
  const lastCode = new Uint32Array(lines.length + 1);
  let depth = 0;
  let quote = null;
  let rawEnd = null;
  for (const [index, line] of lines.entries()) {
    let code = Boolean((quote || rawEnd) && (!rust || /\S/.test(line)));
    // A Rust script may start with an interpreter path containing quotes.
    if (rust && index === 0 && /^#!\s*\/[^/*]/.test(line)) {
      lastCode[1] = 1;
      continue;
    }
    let canStartRegex = true;
    for (let i = 0; i < line.length;) {
      const ch = line[i];
      if (depth) {
        if (line.startsWith(close, i)) {
          depth--;
          i += close.length;
        } else if (rust && line.startsWith(open, i)) {
          depth++;
          i += open.length;
        } else i++;
        continue;
      }
      if (rawEnd) {
        const end = line.indexOf(rawEnd, i);
        if (end < 0) break;
        i = end + rawEnd.length;
        rawEnd = null;
        continue;
      }
      if (quote) {
        if (ch === quote) quote = null;
        i += ch === '\\' ? 2 : 1;
        canStartRegex = false;
        continue;
      }
      if (/\s/.test(ch)) { i++; continue; }
      if (open && line.startsWith(open, i)) {
        depth++;
        i += open.length;
        continue;
      }
      if (syntax.line.some(prefix => line.startsWith(prefix, i))) break;
      code = true;
      // Rust r"..." and r#"..."# (also br and cr) close on a matching
      // delimiter, even across lines. Backslashes do not escape quotes.
      if (rawString && (ch === 'r' || ch === 'b' || ch === 'c')) {
        rawString.lastIndex = i;
        const start = rawString.exec(line);
        if (start) {
          rawEnd = '"' + start[1];
          i = rawString.lastIndex;
          continue;
        }
      }
      const singleQuote = ch === "'" && (!rust || line[i + 2] === "'" || line[i + 1] === '\\');
      if (syntax.strings && (ch === '"' || ch === "`" || singleQuote)) {
        quote = ch;
      } else if (javascript) {
        // Skip escaped slashes and character classes in regex literals.
        // A division operator must leave following comments visible.
        if (ch === '/' && canStartRegex) {
          let inClass = false;
          for (let j = i + 1; j < line.length; j++) {
            if (line[j] === '\\') j++;
            else if (line[j] === '[') inClass = true;
            else if (line[j] === ']') inClass = false;
            else if (line[j] === '/' && !inClass) { i = j; break; }
          }
          canStartRegex = false;
        } else if (/[a-zA-Z_$]/.test(ch)) {
          const start = i;
          while (i + 1 < line.length && /[\w$]/.test(line[i + 1])) i++;
          canStartRegex = /^(return|throw|case|yield|await|typeof|void|delete|new|in|of)$/.test(line.slice(start, i + 1));
        } else canStartRegex = /[({[,:;=!?&|+*%~^<>/-]/.test(ch);
      }
      i++;
    }
    if (!(javascript && quote === "`") && !(rust && quote === '"')) quote = null;
    lastCode[index + 1] = code ? index + 1 : lastCode[index];
  }
  return {
    lines,
    commentOnly: (start, end) => start >= 1 && end >= start && lastCode[end] < start,
  };
}

export function isCommentOrBlankRange(sourcePath, content, startLine, endLine = startLine) {
  return indexLines(sourcePath, content, true).commentOnly(startLine, endLine);
}

function evidenceFailure(code, message, { subject = {}, evidence = {}, supportedFixes = [] } = {}) {
  throwDiagnosticError(message, [{
    code,
    severity: 'error',
    message,
    subject: { surface: 'repository-evidence', ...subject },
    evidence,
    supportedFixes,
  }]);
}

// Derivation, verification (including batch reads) and publication must see
// the same original objects under the caller's Git environment policy.
export function spawnRepositoryGit(repoRoot, args, { gitEnv = process.env, maxBuffer = MAX_SOURCE_BYTES, encoding, input } = {}) {
  return spawnSync('git', [
    '--no-replace-objects',
    '-c', 'core.fsmonitor=false',
    '-c', 'core.hooksPath=',
    '-C', repoRoot,
    ...args,
  ], {
    encoding, input, maxBuffer, timeout: 60_000, windowsHide: true,
    // Older Git may ignore NO_LAZY_FETCH; no transport is needed for local reads.
    env: {
      ...gitEnv,
      GIT_NO_LAZY_FETCH: '1',
      GIT_ALLOW_PROTOCOL: '',
      GIT_TERMINAL_PROMPT: '0',
      NoDefaultCurrentDirectoryInExePath: '1',
    },
  });
}

export function runGit(repoRoot, args, gitEnv) {
  const result = spawnRepositoryGit(repoRoot, args, { gitEnv, encoding: 'utf8' });
  if (result.error) evidenceFailure('repository-evidence/git-unavailable', `Could not run Git: ${result.error.message}`, {
    evidence: { reason: result.error.message },
    supportedFixes: ['install Git and ensure it is available on PATH'],
  });
  return result;
}

// Check types in one session, then read only blobs whose cited lines need
// verification. Path-only references never require loading the file contents.
function prefetchBlobs(repoRoot, objectNeedsContent, gitEnv) {
  const blobs = readBatchObjects(repoRoot, [...objectNeedsContent.keys()], false, gitEnv);
  if (!blobs) return null;
  const readable = [...objectNeedsContent].filter(([object, needsContent]) => {
    const blob = blobs.get(object);
    return needsContent && blob?.type === 'blob' && blob.size <= MAX_SOURCE_BYTES;
  }).map(([object]) => object);
  const contents = readBatchObjects(repoRoot, readable, true, gitEnv);
  if (contents) for (const [object, blob] of contents) blobs.set(object, blob);
  // Failed or oversized reads fall back in source order to the original
  // per-file path, preserving its size limit and diagnostic behavior.
  return blobs;
}

// Shared by repository verification and the investigation CLI for pinned, offline reads.
export function readBatchObjects(repoRoot, objects, includeContent, gitEnv) {
  if (!objects.length) return new Map();
  const mode = includeContent ? '--batch' : '--batch-check';
  const result = spawnRepositoryGit(repoRoot, ['cat-file', mode], {
    gitEnv,
    input: objects.join('\n') + '\n',
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error || result.status !== 0 || !Buffer.isBuffer(result.stdout)) return null;
  const buffer = result.stdout;
  const blobs = new Map();
  let cursor = 0;
  for (const object of objects) {
    const newline = buffer.indexOf(0x0a, cursor);
    if (newline < 0) return null;
    const header = buffer.toString('utf8', cursor, newline);
    cursor = newline + 1;
    if (header.endsWith(' missing')) {
      blobs.set(object, { missing: true });
      continue;
    }
    const parts = header.split(' ');
    const size = Number(parts[2]);
    if (parts.length !== 3 || !Number.isSafeInteger(size) || size < 0) return null;
    const blob = { type: parts[1], size };
    if (includeContent) {
      if (cursor + size >= buffer.length || buffer[cursor + size] !== 0x0a) return null;
      blob.content = buffer.toString('utf8', cursor, cursor + size);
      cursor += size + 1;
    }
    blobs.set(object, blob);
  }
  return blobs;
}

function gitValue(git, args, failure) {
  const result = git(args);
  if (result.status !== 0) evidenceFailure('repository-evidence/git-command', failure, {
    evidence: { gitArgs: args, exitCode: result.status },
    supportedFixes: ['use the intended local Git repository and verify its origin and revision'],
  });
  // Remove Git's record terminator without changing whitespace in a path.
  return result.stdout.replace(/\n$/, '');
}

function verifiedSourcePath(value, where) {
  const authoredPath = String(value || '');
  if (authoredPath === '.' || authoredPath === './') return '.';
  // Match code-analysis directory anchors while keeping internal dot/parent
  // segments forbidden. These are syntax aliases, not filesystem traversal.
  const sourcePath = authoredPath.replace(/^\.\//, '').replace(/\/$/, '');
  // path-contract-allow: git-path -- Git tree entries use repository-relative POSIX syntax.
  if (!sourcePath || sourcePath.startsWith('/') || sourcePath.includes('\\') || CONTROL_CHARACTER_RE.test(sourcePath)) {
    evidenceFailure('repository-evidence/path-invalid', `${where} must be a repo-relative POSIX path.`, {
      subject: { path: where },
      evidence: { authoredPath: sourcePath },
      supportedFixes: ['use a repository-relative path with forward slashes'],
    });
  }
  const segments = sourcePath.split('/');
  if (segments.some((segment) => !segment || segment === '.' || segment === '..') || segments[0] === '.git') {
    evidenceFailure('repository-evidence/path-escape', `${where} must stay inside the repository and may not address .git.`, {
      subject: { path: where },
      evidence: { authoredPath: sourcePath },
      supportedFixes: ['remove empty, dot, parent, or .git path segments'],
    });
  }
  return segments.join('/');
}

const sourceObject = (revision, sourcePath) => `${revision}:${sourcePath === '.' ? '' : sourcePath}`;

function sourceLines(content) {
  const lines = content.split(/\r\n?|\n/);
  if (lines.at(-1) === '') lines.pop();
  return lines;
}

// PR table and story anchors use the same pinned Git blobs and line counting
// as diagram evidence. Batch reads keep repeated navigation anchors cheap.
export function verifyRepositorySourceAnchors(repoRoot, anchors) {
  const checked = anchors.map((anchor) => {
    try {
      return { ...anchor, path: withDiagnosticRecordingSuppressed(() => verifiedSourcePath(anchor.path, anchor.subject.path)) };
    } catch {
      evidenceFailure('pr-pack/invalid-source-anchor', `${anchor.subject.path} must use a repository-relative POSIX path.`, {
        subject: anchor.subject, evidence: { sourcePath: anchor.path },
        supportedFixes: ['use a repository-relative path with forward slashes'],
      });
    }
  });
  const needsContent = new Map();
  for (const anchor of checked) {
    const object = `${anchor.revision}:${anchor.path}`;
    needsContent.set(object, needsContent.get(object) || anchor.line !== undefined);
  }
  const blobs = prefetchBlobs(repoRoot, needsContent);
  for (const anchor of checked) {
    const object = `${anchor.revision}:${anchor.path}`;
    const blob = blobs?.get(object);
    const type = blob ? blob.type : runGit(repoRoot, ['cat-file', '-t', object]).stdout.trim();
    let reason = type !== 'blob' ? 'does not identify a readable file' : null;
    let lineCount;
    if (!reason && anchor.line !== undefined) {
      const content = blob && Object.hasOwn(blob, 'content') ? { status: 0, stdout: blob.content } : runGit(repoRoot, ['show', object]);
      if (content.status !== 0) reason = 'could not be read';
      else {
        lineCount = sourceLines(content.stdout).length;
        if (anchor.line > lineCount) reason = `requests line ${anchor.line}, but the file has ${lineCount} lines`;
      }
    }
    if (reason) evidenceFailure('pr-pack/invalid-source-anchor', `${anchor.subject.path} ${reason} at revision ${anchor.revision}.`, {
      subject: anchor.subject,
      evidence: { sourcePath: anchor.path, revision: anchor.revision, ...(anchor.line !== undefined ? { line: anchor.line } : {}), ...(lineCount !== undefined ? { lineCount } : {}) },
      supportedFixes: ['reread the file at the pinned revision and use an existing path and line'],
    });
  }
}

function evidenceEntries(diagramType, diagram) {
  const collection = NODE_COLLECTIONS[diagramType];
  return [collection, RELATIONSHIP_COLLECTIONS[diagramType]].flatMap(key => {
    if (!key || !Array.isArray(diagram?.[key])) return [];
    const field = key === collection ? 'sources' : 'citations';
    return diagram[key].flatMap((node, nodeIndex) => Array.isArray(node?.[field]) && node[field].length
      ? [{ node, nodeIndex, collection: key, field }] : []);
  });
}

export function hasRepositoryEvidence(diagramType, diagram) {
  return Boolean(NODE_COLLECTIONS[diagramType] && (diagram?.meta?.repository || evidenceEntries(diagramType, diagram).length));
}

export function commentOnlyWarning(at, nodeSubject, source, revision) {
  const span = source.endLine && source.endLine !== source.line ? `${source.line}-${source.endLine}` : `${source.line}`;
  return {
    code: 'repository-evidence/comment-only-citation',
    severity: 'warning',
    message: `${at} cites only comments or blank lines (${source.path}:${span}); cite executable code or a live call site for behavior claims.`,
    subject: { surface: 'repository-evidence', path: at, ...nodeSubject },
    evidence: { sourcePath: source.path, line: source.line, ...(source.endLine ? { endLine: source.endLine } : {}), revision },
    supportedFixes: ['expand or move the cited range to include executable code or the live call site'],
  };
}

export function verifyRepositoryEvidence(diagramType, diagram, repoRootInput, { warnings, gitEnv } = {}) {
  const collection = NODE_COLLECTIONS[diagramType];
  const entries = evidenceEntries(diagramType, diagram);
  if (!collection || (!diagram?.meta?.repository && !entries.length)) return null;

  const repository = diagram.meta?.repository;
  if (!repository) evidenceFailure('repository-evidence/repository-required', 'Repository evidence requires /meta/repository.', {
    subject: { path: '/meta/repository', diagramType, collection },
    supportedFixes: [`add the pinned repository metadata or remove unpinned sources and citations`],
  });
  if (!FULL_SHA_RE.test(repository.revision || '')) {
    evidenceFailure('repository-evidence/revision-invalid', '/meta/repository/revision must be a full 40-character commit SHA.', {
      subject: { path: '/meta/repository/revision' },
      evidence: { revision: repository.revision },
      supportedFixes: ['pin one full 40-character commit SHA'],
    });
  }
  const location = parseRepositoryRemote(repository.url, { authored: true, provider: repository.provider });
  if (!location) {
    // A filesystem path is the common authoring mistake: the field carries the
    // remote origin identity, which `git remote get-url origin` reports.
    const filesystemPath = /^(?:[\\/]|~|\.{1,2}(?:[\\/]|$)|[A-Za-z]:[\\/])/.test(String(repository.url ?? ''));
    evidenceFailure('repository-evidence/url-invalid', '/meta/repository/url must be a credential-free HTTP(S) or Git SSH repository address without query, fragment, or dot segments.', {
      subject: { path: '/meta/repository/url' },
      evidence: filesystemPath ? { authoredValueLooksLike: 'local filesystem path; the expected value is the remote origin address' } : {},
      supportedFixes: ['run `git remote get-url origin` inside --repo-root and declare that credential-free address', 'use link_mode: local-only for internal repositories'],
    });
  }
  const linkMode = repository.link_mode ?? 'web';
  if (!['web', 'local-only'].includes(linkMode)) evidenceFailure('repository-evidence/link-mode-invalid', 'Repository link_mode must be web or local-only.');
  if (repository.provider !== undefined && (!['github', 'gitee', 'gitlab'].includes(repository.provider) || repository.provider !== location.provider)) {
    evidenceFailure('repository-evidence/provider-invalid', 'Repository provider must match its supported public host (github.com, gitee.com or gitlab.com); gitlab also names a self-managed GitLab host.', {
      subject: { path: '/meta/repository/provider' },
      supportedFixes: ['use the matching provider or omit provider and select link_mode: local-only'],
    });
  }
  // GitLab projects may sit in nested groups; GitHub and Gitee are owner/repository.
  const webPath = location.provider === 'gitlab' ? /^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+$/ : /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
  const webUrl = webPath.test(location.path) ? location.webUrl : null;
  if (linkMode === 'web' && !webUrl) {
    evidenceFailure('repository-evidence/links-unsupported', 'Web source links require a supported HTTPS URL or standard SSH on github.com, gitee.com or gitlab.com.', {
      subject: { path: '/meta/repository/url' },
      supportedFixes: ['use a canonical GitHub, Gitee, or GitLab HTTPS URL; declare provider: gitlab for a self-managed GitLab host', 'select link_mode: local-only to retain local verification without web links'],
    });
  }
  if (!repoRootInput) {
    evidenceFailure('repository-evidence/root-required', 'This diagram declares source evidence. Pass --repo-root <repository> so Archify can verify it before rendering.', {
      subject: { path: '/meta/repository' },
      supportedFixes: ['pass --repo-root with the matching local Git checkout'],
    });
  }

  const requestedRoot = path.resolve(repoRootInput);
  let realRoot;
  try {
    realRoot = fs.realpathSync(requestedRoot);
  } catch (error) {
    evidenceFailure('repository-evidence/root-unreadable', `Could not resolve evidence repository root "${requestedRoot}": ${error.message}`, {
      subject: { repoRoot: requestedRoot },
      evidence: { reason: error.message },
      supportedFixes: ['pass one readable local repository directory'],
    });
  }
  const git = args => runGit(realRoot, args, gitEnv);
  const gitRoot = gitValue(git, ['rev-parse', '--show-toplevel'], `Evidence root "${realRoot}" is not a Git repository.`);
  const rootIdentity = sameEntry(realRoot, gitRoot);
  if (rootIdentity.status === 'unknown') {
    evidenceFailure('repository-evidence/root-identity-indeterminate', 'Could not determine whether the evidence root is the Git top-level directory.', {
      subject: { repoRoot: realRoot },
      evidence: { gitTopLevel: gitRoot, relation: rootIdentity.reason },
      supportedFixes: ['pass the readable Git top-level directory using its canonical filesystem path'],
    });
  }
  if (rootIdentity.status === 'different') {
    evidenceFailure('repository-evidence/root-not-top-level', `Evidence root must be the Git top-level directory: ${gitRoot}`, {
      subject: { repoRoot: realRoot },
      evidence: { gitTopLevel: gitRoot },
      supportedFixes: [`pass --repo-root ${gitRoot}`],
    });
  }
  const origin = gitValue(git, ['remote', 'get-url', 'origin'], 'Evidence repository must have an origin remote.').trim();
  if (parseRepositoryRemote(origin, { provider: repository.provider })?.identity !== location.identity) {
    const safeOrigin = redactRepositoryRemote(origin);
    evidenceFailure('repository-evidence/origin-mismatch', `Evidence repository origin ${JSON.stringify(safeOrigin)} does not match ${JSON.stringify(repository.url)}.`, {
      subject: { repoRoot: realRoot },
      evidence: { localOrigin: safeOrigin, authoredRepository: repository.url },
      supportedFixes: ['use the matching local checkout or correct the authored repository URL'],
    });
  }

  const revision = repository.revision.toLowerCase();
  const commit = git(['cat-file', '-t', revision]);
  if (commit.status !== 0) {
    evidenceFailure('repository-evidence/revision-unavailable', `Evidence revision ${revision} is not available in the local repository.`, {
      subject: { repoRoot: realRoot },
      evidence: { revision },
      supportedFixes: ['fetch the pinned commit or pin an available full commit SHA'],
    });
  }
  // Removed nodes and relationships describe code that no longer exists at `revision`; their
  // citations are checked against the declared merge-base instead.
  let baseRevision = null;
  if (repository.base_revision !== undefined) {
    if (!FULL_SHA_RE.test(repository.base_revision || '')) {
      evidenceFailure('repository-evidence/base-revision-invalid', '/meta/repository/base_revision must be a full 40-character commit SHA.', {
        subject: { path: '/meta/repository/base_revision' },
        evidence: { baseRevision: repository.base_revision },
        supportedFixes: ['pin the merge-base as one full 40-character commit SHA'],
      });
    }
    baseRevision = repository.base_revision.toLowerCase();
    const baseCommit = git(['cat-file', '-e', `${baseRevision}^{commit}`]);
    if (baseCommit.status !== 0) {
      evidenceFailure('repository-evidence/base-revision-unavailable', `Evidence base revision ${baseRevision} is not available in the local repository.`, {
        subject: { repoRoot: realRoot },
        evidence: { baseRevision },
        supportedFixes: ['fetch the merge-base commit or pin an available full commit SHA'],
      });
    }
  }
  const elementRevision = (node) => (node?.change === 'removed' && baseRevision ? baseRevision : revision);

  if (commit.stdout.trim() !== 'commit') {
    evidenceFailure('repository-evidence/revision-not-commit', `Evidence revision ${revision} must identify a commit object.`, {
      subject: { repoRoot: realRoot },
      evidence: { revision, objectType: commit.stdout.trim() },
      supportedFixes: ['pin the full peeled commit SHA instead of a tag, tree or blob object ID'],
    });
  }

  // The batch is an optimization only: every path, line-range, file and line
  // check still runs in source order in the verification loop below, so a
  // citation the batch cannot answer for never reorders the diagnostics.
  const citedObjects = new Map();
  for (const { nodeIndex, node, collection, field } of entries) {
    for (const [sourceIndex, authored] of node[field].entries()) {
      const at = `/${collection}/${nodeIndex}/${field}/${sourceIndex}`;
      let sourcePath;
      try {
        sourcePath = withDiagnosticRecordingSuppressed(() => verifiedSourcePath(authored.path, `${at}/path`));
      } catch {
        continue;
      }
      const object = sourceObject(elementRevision(node), sourcePath);
      citedObjects.set(object, citedObjects.get(object) || Boolean(authored.line));
    }
  }
  const prefetchedBlobs = prefetchBlobs(realRoot, citedObjects, gitEnv);
  // Removed elements can cite the same path at a different revision.
  const lineIndexes = new Map();

  const nodes = Object.create(null);
  const claims = [];
  const sourceDiagnostics = [];
  // Timeline and Waterfall v1 already used detail for free-form prose.
  const legacyDetail = diagram.schema_version === 1 && (diagramType === 'timeline' || diagramType === 'waterfall');
  let referenceCount = 0;
  for (const { nodeIndex, node, collection, field } of entries) {
    // `componentId` shipped with the architecture-only path; keep it beside the
    // type-neutral `nodeId` so existing agent handling stays valid.
    const nodeSubject = field === 'citations'
      ? { diagramType, collection, index: nodeIndex, ...(node.id ? { edgeId: node.id } : {}) }
      : { diagramType, collection, nodeId: node.id, ...(collection === 'components' ? { componentId: node.id } : {}) };
    const verified = [];
    const text = claimText(node);
    const symbols = new Set(node.detail && !legacyDetail ? [...text.matchAll(/`([^`]+)`/g)].map(match => match[1]) : []);
    const revision = elementRevision(node);
    for (const [sourceIndex, authored] of node[field].entries()) {
      const at = `/${collection}/${nodeIndex}/${field}/${sourceIndex}`;
      const where = `${at}/path`;
      try {
        const source = {
          path: verifiedSourcePath(authored.path, where),
          ...(authored.line ? { line: authored.line } : {}),
          ...(authored.end_line ? { endLine: authored.end_line } : {}),
          ...(authored.label ? { label: authored.label } : {}),
        };
        if (source.endLine && !source.line) {
          evidenceFailure('repository-evidence/line-required', `${at}/end_line requires line.`, {
            subject: { path: `${at}/end_line`, ...nodeSubject },
            supportedFixes: ['add line or remove end_line'],
          });
        }
        if (source.endLine && source.endLine < source.line) {
          evidenceFailure('repository-evidence/line-range-invalid', `${at}/end_line must be greater than or equal to line.`, {
            subject: { path: at, ...nodeSubject },
            evidence: { line: source.line, endLine: source.endLine },
            supportedFixes: ['use an end_line greater than or equal to line'],
          });
        }
        const object = sourceObject(revision, source.path);
        const prefetched = prefetchedBlobs ? prefetchedBlobs.get(object) : undefined;
        const objectType = prefetched
          ? prefetched.missing ? null : prefetched.type
          : (() => {
            const type = git(['cat-file', '-t', object]);
            return type.status === 0 ? type.stdout.trim() : null;
          })();
        if (objectType === 'tree' && source.line) {
          evidenceFailure('repository-evidence/directory-line', `${where} identifies a directory; only files have source lines.`, {
            subject: { path: at, ...nodeSubject },
            evidence: { sourcePath: source.path, revision },
            supportedFixes: ['remove line and end_line for a directory reference, or cite a file inside the directory'],
          });
        }
        if (objectType !== 'blob' && objectType !== 'tree') {
          // A promisor blob can exist in the pinned tree without being stored
          // locally. Do not tell the caller to change a correct source path.
          const tree = git(['ls-tree', '-z', revision, '--', source.path]);
          const knownObject = tree.status === 0 && tree.stdout.split('\0').some((entry) => {
            const separator = entry.indexOf('\t');
            return entry.slice(separator + 1) === source.path
              && /^\d+ (?:blob|tree) [a-f0-9]+$/.test(entry.slice(0, separator));
          });
          if (knownObject) {
            evidenceFailure('repository-evidence/object-unavailable', `${where} exists at revision ${revision}, but its content is unavailable in the local repository.`, {
              subject: { path: where, ...nodeSubject },
              evidence: { sourcePath: source.path, revision },
              supportedFixes: ['explicitly fetch the pinned source objects into the local checkout, then retry verification'],
            });
          }
          evidenceFailure('repository-evidence/file-missing', `${where} does not identify a file or directory at revision ${revision}.`, {
            subject: { path: where, ...nodeSubject },
            evidence: { sourcePath: source.path, revision },
            supportedFixes: ['use a file or directory path that exists at the pinned revision'],
          });
        }
        if (source.line) {
          let index = lineIndexes.get(object);
          if (!index) {
            const content = prefetched && Object.hasOwn(prefetched, 'content')
              ? { status: 0, stdout: prefetched.content }
              : git(['show', '--no-textconv', object]);
            if (content.status !== 0) evidenceFailure('repository-evidence/file-unreadable', `${where} could not be read at revision ${revision}.`, {
              subject: { path: where, ...nodeSubject },
              evidence: { sourcePath: source.path, revision },
              supportedFixes: ['verify the pinned blob is readable in the local checkout'],
            });
            index = indexLines(source.path, content.stdout, Boolean(warnings));
            lineIndexes.set(object, index);
          }
          const lineCount = index.lines.length;
          const requestedLine = source.endLine || source.line;
          if (requestedLine > lineCount) {
            evidenceFailure('repository-evidence/line-out-of-range', `${at} requests line ${requestedLine}, but ${source.path} has ${lineCount} lines at revision ${revision}.`, {
              subject: { path: at, ...nodeSubject },
              evidence: { sourcePath: source.path, line: source.line, ...(source.endLine ? { endLine: source.endLine } : {}), requestedLine, lineCount, revision },
              supportedFixes: [source.endLine && source.line <= lineCount
                ? `set end_line to ${lineCount}, the last line of ${source.path}`
                : `reread ${source.path} (${lineCount} lines) and cite the lines that show the fact`],
            });
          }
          if (warnings && index.commentOnly(source.line, requestedLine)) {
            warnings.push(commentOnlyWarning(at, nodeSubject, source, revision));
          }
          if (symbols.size) {
            const excerpt = index.lines.slice(source.line - 1, requestedLine).join('\n');
            for (const symbol of symbols) {
              const escaped = symbol.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
              if (new RegExp('(?<![\\w$])' + escaped + '(?![\\w$])').test(excerpt)) symbols.delete(symbol);
            }
          }
        }
        symbols.delete(source.path);
        // A directory proves only the pinned tree path exists. Do not expand
        // its descendants or imply that every file under it was inspected.
        if (objectType === 'tree') source.kind = 'directory';
        verified.push({
          ...source,
          ...(revision !== repository.revision.toLowerCase() ? { revision } : {}),
          ...(linkMode === 'web' ? { href: repositorySourceHref(location.provider, webUrl, revision, source) } : {}),
        });
        referenceCount += 1;
      } catch (error) {
        // Independent citations can be repaired together. Keep the first
        // diagnostic and source order; an invalid reference never verifies.
        if (!error?.archifyDiagnostics?.length) throw error;
        sourceDiagnostics.push(...error.archifyDiagnostics);
        // An unavailable Git process or an oversized read is not a bad
        // citation. Stop rather than repeat that failure for every source.
        if (error.archifyDiagnostics.some(({ code }) => code === 'repository-evidence/git-unavailable')) {
          throwDiagnosticError(sourceDiagnostics[0].message, sourceDiagnostics);
        }
      }
    }
    if (symbols.size && verified.length === node[field].length) {
      sourceDiagnostics.push({
        code: 'repository-evidence/uncited-symbol', severity: 'error',
        subject: { ...nodeSubject, path: `/${collection}/${nodeIndex}/${field}` },
        message: `The label and detail claim symbols absent from the cited lines: ${[...symbols].join(', ')}.`,
        supportedFixes: ['Cite the pinned line ranges containing each backtick-quoted symbol.'],
      });
    }
    if (field === 'sources') nodes[node.id] = verified;
    if (node.detail || field === 'citations') {
      claims.push({
        path: `/${collection}/${nodeIndex}`, text, sources: verified,
        ...(field === 'citations' ? { edgeKey: String(nodeIndex) } : {}),
      });
    }
  }
  if (sourceDiagnostics.length) {
    throwDiagnosticError(sourceDiagnostics[0].message, sourceDiagnostics);
  }
  if (!Object.keys(nodes).length) {
    evidenceFailure('repository-evidence/source-required', `/meta/repository requires at least one /${collection} source reference.`, {
      subject: { path: '/meta/repository', diagramType, collection },
      supportedFixes: [`add at least one verified /${collection} source or remove repository metadata`],
    });
  }

  return {
    schemaVersion: 1,
    verified: true,
    repository: {
      url: linkMode === 'web' ? webUrl : location.url,
      revision,
      shortRevision: revision.slice(0, 7),
      ...(baseRevision ? { baseRevision, shortBaseRevision: baseRevision.slice(0, 7) } : {}),
      label: location.provider === 'github' ? location.path : (linkMode === 'web' ? webUrl : location.url).replace(/^(?:https?:\/\/|ssh:\/\/git@|git@)/, ''),
      ...(linkMode === 'web' ? { href: repositoryTreeHref(location.provider, webUrl, revision) } : { linkMode }),
    },
    referenceCount,
    nodes,
    ...(claims.length ? { claims } : {}),
  };
}
