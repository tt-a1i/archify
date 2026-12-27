import fs from 'node:fs';
import path from 'node:path';
import { PrPackError } from './manifest.mjs';
import {
  PACK_END, PACK_START, applyPrArtifactLinks, assetPlaceholder, assertNoRiskVerdict,
  fillAssets, htmlHasPayloads, isArchifyViewerHtml, locatePackBlock, parseViewSlots,
  replacePackBlock, resolveLogicalPrimaryView, sha256,
} from './markdown.mjs';
import { createExecutor, fail, preparePublication, withStagedAttachments } from './attach-common.mjs';
import { attachGitLab } from './attach-gitlab.mjs';
import { buildPrPackArtifactName, publishPrArtifact, resolveGithubToken, validateArtifactHtmlUrl } from '../shared/github-artifacts.mjs';
import { containedBy } from '../renderers/shared/path-semantics.mjs';
import { parseRepositoryRemote } from '../renderers/shared/repository-location.mjs';

export const MAX_ATTACHMENTS = 50;
export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
export const MIN_GH_VERSION = [2, 99, 0];
export const ATTACH_TARGETS = ['body', 'comment'];
export const DEFAULT_ARTIFACT_BATCH_TIMEOUT_MS = 45_000;
const COMMIT_OID_RE = /^[0-9a-f]{40}$/i;
const HTML_RELATIVE_PATH_RE = /^views\/[A-Za-z0-9._-]+\.html$/;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;
const ASSET_URL_RE = 'https://github\\.com/user-attachments/assets/[A-Za-z0-9._-]+';
const TOKEN_RE = new RegExp(`!\\[archify-asset-(\\d+):([a-f0-9]{16})\\]\\((${ASSET_URL_RE})\\)`, 'g');
const GITHUB_PR_URL = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/pull\/(\d+)(?:[/?#].*)?$/i;

export function createGhExecutor(options = {}) {
  return createExecutor({ binary: 'gh', ...options });
}

function runGh(gh, args, { input, stage, code, label } = {}) {
  const result = gh({ args, input });
  if (result.status !== 0) {
    fail(code || 'pr-attach/gh-failed', stage, `${label || `gh ${args[0]}`} failed${result.status === null ? '' : ` (exit ${result.status})`}: ${(result.stderr || result.stdout || '').trim() || 'no output'}`, {
      subject: { command: ['gh', ...args.slice(0, 3)].join(' ') },
      supportedFixes: ['run the same gh command manually to inspect the failure'],
    });
  }
  return result.stdout;
}

export function parseGhVersion(output) {
  const match = /gh version (\d+)\.(\d+)\.(\d+)/.exec(output || '');
  return match ? match.slice(1, 4).map(Number) : null;
}

export function supportsAttach(version) {
  if (!version) return false;
  for (let index = 0; index < 3; index += 1) {
    if (version[index] > MIN_GH_VERSION[index]) return true;
    if (version[index] < MIN_GH_VERSION[index]) return false;
  }
  return true;
}

export function parsePullRequest(reference, repoOption) {
  const text = String(reference ?? '').trim();
  const url = GITHUB_PR_URL.exec(text);
  if (url) {
    if (repoOption && repoOption !== url[1]) {
      fail('pr-attach/repo-mismatch', 'arguments', `--repo ${repoOption} does not match the pull request URL repository ${url[1]}.`, { supportedFixes: ['drop --repo or make it match the URL'] });
    }
    return { number: Number(url[2]), repo: url[1] };
  }
  if (/^\d+$/.test(text)) return { number: Number(text), repo: repoOption || null };
  fail('pr-attach/invalid-pull-request', 'arguments', `"${text}" is not a pull request number or https://github.com/<owner>/<repo>/pull/<n> URL.`, { supportedFixes: ['pass the PR number with --repo owner/name, or the full PR URL'] });
  return null;
}

function loadReceipt(receiptInput) {
  const receiptPath = path.resolve(receiptInput);
  let receipt;
  try {
    receipt = JSON.parse(fs.readFileSync(receiptPath, 'utf8'));
  } catch (error) {
    fail('input/not-found', 'receipt', `Could not read build receipt ${receiptPath}: ${error.message}`, { supportedFixes: ['pass the pr-pack.receipt.json written by archify pr build'] });
  }
  if (receipt?.kind !== 'pr-pack-receipt' || !Array.isArray(receipt.assets) || !receipt.markdown?.path) {
    fail('pr-attach/invalid-receipt', 'receipt', `${receiptPath} is not an archify pr build receipt.`, { supportedFixes: ['pass the pr-pack.receipt.json written by archify pr build'] });
  }
  let markdown;
  try {
    markdown = fs.readFileSync(receipt.markdown.path, 'utf8').replace(/\n$/, '');
  } catch (error) {
    fail('pr-attach/markdown-missing', 'receipt', `Could not read the Markdown draft ${receipt.markdown.path}: ${error.message}`, { supportedFixes: ['rebuild the pack with archify pr build'] });
  }
  if (sha256(markdown) !== receipt.markdown.sha256) {
    fail('pr-attach/markdown-drifted', 'receipt', `The Markdown draft ${receipt.markdown.path} no longer matches the build receipt; rebuild before attaching.`, { supportedFixes: ['run archify pr build again instead of editing pr-pack.md by hand'] });
  }
  if (!locatePackBlock(markdown)) {
    fail('pr-attach/anchors-missing', 'receipt', 'The Markdown draft lacks the archify-pr-pack anchors.', { supportedFixes: ['rebuild the pack with archify pr build'] });
  }
  const assetIds = Object.create(null);
  for (const asset of receipt.assets) {
    if (typeof asset?.id !== 'string' || !/^[A-Za-z0-9_.-]+$/.test(asset.id) || assetIds[asset.id]
        || !markdown.includes(assetPlaceholder(asset.id))) {
      fail('pr-attach/attachment-list-mismatch', 'receipt', 'The build receipt must list each Markdown attachment exactly once.', { supportedFixes: ['rebuild the pack with archify pr build'] });
    }
    assetIds[asset.id] = true;
  }
  if (fillAssets(markdown, assetIds).missing.length) {
    fail('pr-attach/attachment-list-mismatch', 'receipt', 'The Markdown draft references attachments absent from the build receipt.', { supportedFixes: ['rebuild the pack with archify pr build'] });
  }
  return { receiptPath, receipt, markdown };
}

function checkAttachments(assets, platform) {
  if (platform === 'github' && assets.length > MAX_ATTACHMENTS) {
    fail('pr-attach/too-many-attachments', 'preflight', `${assets.length} attachments exceed the GitHub limit of ${MAX_ATTACHMENTS} per edit.`, {
      evidence: { attachments: assets.length, limit: MAX_ATTACHMENTS },
      supportedFixes: ['reduce the number of views or use a single theme for some views'],
    });
  }
  return assets.map((asset, index) => {
    let stat;
    try {
      stat = fs.statSync(asset.path);
    } catch (error) {
      fail('pr-attach/attachment-missing', 'preflight', `Attachment ${asset.path} is missing: ${error.message}`, { subject: { asset: asset.id }, supportedFixes: ['rebuild the pack with archify pr build'] });
    }
    if (!stat.isFile()) {
      fail('pr-attach/attachment-missing', 'preflight', `Attachment ${asset.path} must be a regular file.`, { subject: { asset: asset.id }, supportedFixes: ['rebuild the pack with archify pr build'] });
    }
    if (platform === 'github' && stat.size >= MAX_ATTACHMENT_BYTES) {
      fail('pr-attach/attachment-too-large', 'preflight', `Attachment ${asset.path} is ${stat.size} bytes; GitHub rejects files of ${MAX_ATTACHMENT_BYTES} bytes or more.`, {
        subject: { asset: asset.id }, evidence: { bytes: stat.size, limit: MAX_ATTACHMENT_BYTES },
        supportedFixes: ['simplify the diagram or split it into collapsed views'],
      });
    }
    let content;
    try {
      content = fs.readFileSync(asset.path);
    } catch (error) {
      fail('pr-attach/attachment-missing', 'preflight', `Could not read attachment ${asset.path}: ${error.message}`, { subject: { asset: asset.id }, supportedFixes: ['rebuild the pack with archify pr build'] });
    }
    const digest = sha256(content);
    if (asset.bytes !== content.length || asset.sha256 !== digest) {
      fail('pr-attach/attachment-drifted', 'preflight', `Attachment ${asset.path} no longer matches the build receipt.`, {
        subject: { asset: asset.id }, supportedFixes: ['rebuild the pack with archify pr build before attaching'],
      });
    }
    const hash = digest.slice(0, 16);
    return { ...asset, content, token: `archify-asset-${index}:${hash}`, index, hash };
  });
}

function githubRepositoryIdentity(repository) {
  return parseRepositoryRemote(`https://github.com/${repository}`)?.identity;
}

function checkRepository(declared, target) {
  if (!declared) return;
  const remote = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(declared) ? `https://github.com/${declared}` : declared;
  const expected = parseRepositoryRemote(remote)?.identity;
  const actual = githubRepositoryIdentity(target);
  if (!expected || expected !== actual) {
    fail('pr-attach/repo-mismatch', 'preflight', 'The pull request repository differs from the build receipt repository.', {
      supportedFixes: ['pass the pull request for the declared repository or rebuild with the correct repository'],
    });
  }
}

// GitHub reads attachment references with a CommonMark parser, where a
// backslash escapes the next character and whitespace ends an unquoted
// destination. Windows receipts get forward slashes, and any path that still
// contains whitespace, parentheses, or angle brackets is wrapped in <...>.
// The same spelling is used for --attach so the reference and the upload agree.
export function portableAttachmentPath(filePath) {
  const windows = path.sep === '\\' || /^[A-Za-z]:[\\/]/.test(filePath) || filePath.startsWith('\\\\');
  return windows ? filePath.replace(/\\/g, '/') : filePath;
}

export function markdownDestination(filePath) {
  const portable = portableAttachmentPath(filePath);
  return /[\s()<>]/.test(portable) ? `<${portable.replace(/</g, '%3C').replace(/>/g, '%3E')}>` : portable;
}

function tokenBlock(attachments) {
  return [PACK_START, ...attachments.map((asset) => `![${asset.token}](${markdownDestination(asset.path)})`), PACK_END].join('\n');
}

export function extractAssetUrls(body, attachments) {
  const found = new Map();
  for (const match of String(body ?? '').matchAll(TOKEN_RE)) {
    found.set(`archify-asset-${match[1]}:${match[2]}`, match[3]);
  }
  const urls = {};
  const missing = [];
  for (const asset of attachments) {
    const url = found.get(asset.token);
    if (url) urls[asset.id] = url;
    else missing.push(asset.id);
  }
  return { urls, missing };
}

function uploadedAssetUrls(body, uploads) {
  const { urls, missing } = extractAssetUrls(body, uploads);
  if (missing.length) {
    fail('pr-attach/asset-mapping-incomplete', 'map', `${missing.length} attachments were not rewritten to user-attachments URLs: ${missing.join(', ')}.`, {
      evidence: { missing, mapped: Object.keys(urls).length },
      supportedFixes: ['retry; if it persists, check that gh rewrote the Markdown image references'],
    });
  }
  return urls;
}

function commentId(comment) {
  const match = /#issuecomment-(\d+)$/.exec(comment?.url || '');
  return match ? Number(match[1]) : null;
}

function normalizePrArtifactsMode(value) {
  if (value === undefined || value === 'auto') return 'auto';
  if (value === true || value === 'on') return 'on';
  if (value === false || value === 'off') return 'off';
  fail('cli/unsupported-option', 'arguments', `Unknown --pr-artifacts mode "${value}". Expected auto, on, or off.`, {
    supportedFixes: ['pass --pr-artifacts, --no-pr-artifacts, or omit for auto mode'],
  });
  return 'auto';
}

function parseGhJson(raw, stage, label) {
  try {
    return JSON.parse(raw);
  } catch {
    fail('pr-attach/pr-unreadable', stage, `${label} did not return valid JSON.`, {
      supportedFixes: ['inspect the pull request state and retry'],
    });
  }
  return null;
}

function matchesExpectedAttachmentBody(observedBody, sentBody, uploadedAssets = []) {
  const observed = String(observedBody ?? '');
  const sent = String(sentBody ?? '');
  if (observed === sent) return true;
  if (!uploadedAssets.length) return false;
  const allowedTokens = new Set(uploadedAssets.map((asset) => asset.token));
  const normalizeSent = (text) => text.replace(
    /!\[(archify-asset-\d+:[a-f0-9]{16})\]\((<[^>]*>|[^)\s]+)\)/g,
    (match, token) => (allowedTokens.has(token) ? `![${token}](<ARCHIFY_UPLOAD_SLOT>)` : match),
  );
  const normalizeObserved = (text) => text.replace(
    /!\[(archify-asset-\d+:[a-f0-9]{16})\]\((https:\/\/github\.com\/user-attachments\/assets\/[A-Za-z0-9._-]+)\)/g,
    (match, token) => (allowedTokens.has(token) ? `![${token}](<ARCHIFY_UPLOAD_SLOT>)` : match),
  );
  return normalizeSent(normalizeObserved(observed)) === normalizeSent(sent);
}

function readVerifiedPackHtml(packRoot, view) {
  const integrity = view.htmlIntegrity;
  const relativePath = integrity?.relativePath;
  const expectedRelativePath = path.posix.join('views', `${view.id}.html`);
  if (
    integrity?.format !== 'archify-viewer-html'
    || typeof relativePath !== 'string'
    || relativePath !== expectedRelativePath
    || !HTML_RELATIVE_PATH_RE.test(relativePath)
    || relativePath.includes('..')
    || relativePath.includes('\\')
    || !Number.isSafeInteger(integrity.bytes)
    || integrity.bytes < 0
    || typeof integrity.sha256 !== 'string'
    || !SHA256_HEX_RE.test(integrity.sha256)
  ) {
    fail('pr-attach/html-integrity-failed', 'preflight', `View "${view.id}" has invalid htmlIntegrity metadata (expected "${expectedRelativePath}").`, {
      subject: { view: view.id, relativePath: relativePath ?? null, expectedRelativePath },
      supportedFixes: ['rebuild the pack with archify pr build before attaching'],
    });
  }
  const viewsDir = path.join(packRoot, 'views');
  const candidatePath = path.resolve(packRoot, relativePath);
  if (view.html !== undefined && view.html !== null && path.resolve(packRoot, view.html) !== candidatePath) {
    fail('pr-attach/html-integrity-failed', 'preflight', `View "${view.id}" html path does not match htmlIntegrity.relativePath.`, {
      subject: { view: view.id },
      supportedFixes: ['rebuild the pack with archify pr build before attaching'],
    });
  }
  let viewsStat;
  let fileStat;
  try {
    viewsStat = fs.lstatSync(viewsDir);
    fileStat = fs.lstatSync(candidatePath);
  } catch (error) {
    fail('pr-attach/html-integrity-failed', 'preflight', `View "${view.id}" HTML artifact is unreadable: ${error.message}`, {
      subject: { view: view.id },
      supportedFixes: ['rebuild the pack with archify pr build before attaching'],
    });
  }
  if (!viewsStat.isDirectory() || viewsStat.isSymbolicLink() || !fileStat.isFile() || fileStat.isSymbolicLink()) {
    fail('pr-attach/html-integrity-failed', 'preflight', `View "${view.id}" HTML artifact must be a regular non-symlink file inside views/.`, {
      subject: { view: view.id },
      supportedFixes: ['rebuild the pack with archify pr build and do not replace views/*.html with symlinks'],
    });
  }
  let realPackRoot;
  let realViewsDir;
  let realCandidate;
  try {
    realPackRoot = fs.realpathSync(packRoot);
    realViewsDir = fs.realpathSync(viewsDir);
    realCandidate = fs.realpathSync(candidatePath);
  } catch (error) {
    fail('pr-attach/html-integrity-failed', 'preflight', `View "${view.id}" HTML artifact could not be resolved: ${error.message}`, {
      subject: { view: view.id },
      supportedFixes: ['rebuild the pack with archify pr build before attaching'],
    });
  }
  const relToViews = path.relative(realViewsDir, realCandidate);
  if (
    containedBy(realPackRoot, realCandidate).status !== 'match'
    || !relToViews
    || relToViews === '..'
    || relToViews.startsWith(`..${path.sep}`)
    || relToViews.includes(path.sep)
  ) {
    fail('pr-attach/html-integrity-failed', 'preflight', `View "${view.id}" HTML artifact escapes the pack views directory.`, {
      subject: { view: view.id },
      supportedFixes: ['rebuild the pack with archify pr build before attaching'],
    });
  }
  const openFlags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0);
  let fd;
  let buffer;
  try {
    fd = fs.openSync(realCandidate, openFlags);
    const fdStat = fs.fstatSync(fd);
    if (!fdStat.isFile() || (process.platform !== 'win32' && fdStat.nlink !== 1)) {
      fail('pr-attach/html-integrity-failed', 'preflight', `View "${view.id}" HTML artifact must be a regular non-hardlinked file.`, {
        subject: { view: view.id },
        supportedFixes: ['rebuild the pack with archify pr build before attaching'],
      });
    }
    buffer = fs.readFileSync(fd);
  } catch (error) {
    if (error instanceof PrPackError) throw error;
    fail('pr-attach/html-integrity-failed', 'preflight', `View "${view.id}" HTML artifact could not be opened safely: ${error.message}`, {
      subject: { view: view.id },
      supportedFixes: ['rebuild the pack with archify pr build before attaching'],
    });
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
  const digest = sha256(buffer);
  if (buffer.length !== integrity.bytes || digest.toLowerCase() !== integrity.sha256.toLowerCase()) {
    fail('pr-attach/html-integrity-failed', 'preflight', `View "${view.id}" HTML artifact no longer matches the build receipt digest.`, {
      subject: { view: view.id },
      supportedFixes: ['rebuild the pack with archify pr build before attaching'],
    });
  }
  const htmlText = buffer.toString('utf8');
  if (!isArchifyViewerHtml(htmlText)) {
    fail('pr-attach/html-integrity-failed', 'preflight', `View "${view.id}" HTML artifact is not a valid Archify Viewer document.`, {
      subject: { view: view.id },
      supportedFixes: ['rebuild the pack with archify pr build before attaching'],
    });
  }
  const actualPayloads = htmlHasPayloads(htmlText);
  if (integrity.payloads !== undefined && Boolean(integrity.payloads) !== actualPayloads) {
    fail('pr-attach/html-integrity-failed', 'preflight', `View "${view.id}" HTML payload indicator does not match the verified HTML bytes.`, {
      subject: { view: view.id },
      supportedFixes: ['rebuild the pack with archify pr build before attaching'],
    });
  }
  return { buffer, bytes: buffer.length, sha256: digest, payloads: actualPayloads, realPath: realCandidate };
}

function inspectPublishableViews(receipt, receiptPath, mode, { markdown, isStalePack = false, isUnpinnedReceipt = false } = {}) {
  const views = Array.isArray(receipt.views) ? receipt.views : [];
  const visibleViews = views.filter((view) => view && !view.storyOnly && typeof view.id === 'string');
  const hasStoryOverview = Boolean(receipt.story) || (receipt.assets || []).some((asset) => Boolean(asset?.story));
  const primaryView = resolveLogicalPrimaryView(visibleViews);
  const preserveStaticViewIds = new Set(!hasStoryOverview && primaryView ? [primaryView.id] : []);
  if (mode === 'off' || !visibleViews.length) {
    return { candidates: [], skipped: [], slots: new Map(), primaryView, preserveStaticViewIds };
  }
  if (isStalePack) {
    const hasHtml = visibleViews.some((view) => Boolean(view.html || view.htmlIntegrity));
    return {
      candidates: [],
      skipped: hasHtml ? [{
        viewId: null, name: null, status: null, degradable: true, reason: 'stale-pack',
        diagnostic: 'Skipped PR Artifacts because build headSha differs from current PR head (--allow-stale); keeping static SVG attachments.',
      }] : [],
      slots: new Map(),
      primaryView,
      preserveStaticViewIds,
    };
  }
  if (isUnpinnedReceipt) {
    const hasHtml = visibleViews.some((view) => Boolean(view.html || view.htmlIntegrity));
    return {
      candidates: [],
      skipped: hasHtml ? [{
        viewId: null, name: null, status: null, degradable: true, reason: 'unpinned-receipt',
        diagnostic: 'Skipped PR Artifacts because the build receipt has no pinned headSha; keeping static SVG attachments.',
      }] : [],
      slots: new Map(),
      primaryView,
      preserveStaticViewIds,
    };
  }

  let slots;
  try {
    slots = parseViewSlots(markdown, visibleViews);
  } catch (error) {
    fail(error.code || 'pr-attach/invalid-view-slot', 'preflight', error.message, {
      supportedFixes: ['rebuild the pack with archify pr build and ensure no authored text contains <!-- archify-view-slot: -->'],
    });
  }

  const packRoot = path.dirname(receiptPath);
  const candidates = [];
  const skipped = [];
  const seenNames = new Map();
  const seenPaths = new Map();
  for (const view of visibleViews) {
    if (!view.html && !view.htmlIntegrity) continue;
    if (!view.htmlIntegrity) {
      skipped.push({
        viewId: view.id,
        name: null,
        status: null,
        degradable: true,
        reason: 'html-integrity-missing',
        diagnostic: `Skipped HTML artifact for view "${view.id}": receipt lacks htmlIntegrity digest; keeping static SVG fallback.`,
      });
      continue;
    }
    const verified = readVerifiedPackHtml(packRoot, view);
    const previousPathOwner = seenPaths.get(verified.realPath);
    if (previousPathOwner) {
      fail('pr-attach/html-path-collision', 'preflight', `Views "${previousPathOwner}" and "${view.id}" reference the same HTML artifact file.`, {
        subject: { views: [previousPathOwner, view.id] },
        supportedFixes: ['give each view its own distinct built HTML file'],
      });
    }
    seenPaths.set(verified.realPath, view.id);

    const slot = slots.get(view.id);
    if (!slot) {
      fail('pr-attach/missing-view-slot', 'preflight', `View "${view.id}" has no corresponding structured view slot in pr-pack.md.`, {
        subject: { view: view.id },
        supportedFixes: ['rebuild the pack with archify pr build before attaching'],
      });
    }

    const isPrimary = view.id === primaryView?.id;
    const name = buildPrPackArtifactName({ viewId: view.id, isPrimary });
    try {
      assertNoRiskVerdict(name, `pr-artifact/${view.id}/name`);
    } catch (error) {
      fail('pr-pack/risk-verdict', 'preflight', error.message, {
        subject: { view: view.id, name },
        evidence: { verdict: error.verdict },
        supportedFixes: ['rename the view id so it does not contain a risk verdict'],
      });
    }
    const previous = seenNames.get(name);
    if (previous) {
      fail('pr-attach/artifact-name-collision', 'preflight', `Views "${previous}" and "${view.id}" resolve to the same PR Artifact name "${name}".`, {
        subject: { views: [previous, view.id], name },
        supportedFixes: ['rename one of the view ids to produce distinct Artifact names'],
      });
    }
    seenNames.set(name, view.id);

    // Reject reserved asset placeholders leaking outside this view's slot BEFORE any remote upload.
    if (view.collapsed && !preserveStaticViewIds.has(view.id)) {
      const outsideSlot = markdown.slice(0, slot.start) + markdown.slice(slot.end);
      for (const theme of ['light', 'dark']) {
        const token = assetPlaceholder(`${view.id}-${theme}`);
        if (outsideSlot.includes(token)) {
          fail('pr-pack/reserved-placeholder', 'preflight', `Authored text outside view slot "${view.id}" contains reserved placeholder "${token}".`, {
            subject: { view: view.id, token },
            supportedFixes: ['remove {{archify:asset:...}} from manifest fields and rebuild'],
          });
        }
      }
    }

    candidates.push({
      view,
      isPrimary,
      name,
      html: verified.buffer.toString('utf8'),
      bytes: verified.bytes,
      sha256: verified.sha256,
      payloads: verified.payloads,
      payloadScope: verified.payloads ? 'includes-payloads' : 'no-payloads',
    });
  }
  return { candidates, skipped, slots, primaryView, preserveStaticViewIds };
}

function summarizeLiveArtifacts(published) {
  return published.map(({ viewId, name, id, number, htmlUrl }) => ({
    viewId,
    name,
    id: id ?? null,
    number: number ?? null,
    htmlUrl,
  }));
}

async function publishPackPrArtifacts({
  mode,
  candidates,
  initialDegraded = [],
  owner,
  repoName,
  pullNumber,
  commitOid,
  token,
  env,
  ghBin = 'gh',
  execGhToken,
  publishImpl,
  fetchImpl,
  apiBaseUrl,
  webBaseUrl,
  batchTimeoutMs = DEFAULT_ARTIFACT_BATCH_TIMEOUT_MS,
}) {
  const report = { mode, published: [], degraded: [...initialDegraded], diagnostics: [], byView: new Map() };
  if (mode === 'off' || !candidates.length) return report;

  if (!COMMIT_OID_RE.test(String(commitOid ?? ''))) {
    report.degraded.push({
      viewId: null, name: null, status: null, degradable: true, reason: 'invalid-commit-oid',
      diagnostic: 'PR head SHA is missing or invalid; falling back to user-attachments.',
    });
    return report;
  }

  const resolvedToken = resolveGithubToken({ token, env, hostname: 'github.com', allowGhCli: true, ghBin, execGhToken });
  if (!resolvedToken) {
    report.degraded.push({
      viewId: null, name: null, status: null, degradable: true, reason: 'missing-token',
      diagnostic: 'No GitHub token available for PR Artifacts; falling back to user-attachments.',
    });
    return report;
  }

  const deadline = Date.now() + Math.max(1, batchTimeoutMs);
  for (let i = 0; i < candidates.length; i += 1) {
    const candidate = candidates[i];
    const { view, isPrimary, name, html } = candidate;
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) {
      for (const rest of candidates.slice(i)) {
        report.degraded.push({
          viewId: rest.view.id,
          name: rest.name,
          status: null,
          degradable: true,
          stopBatch: true,
          reason: 'batch-timeout',
          diagnostic: 'PR Artifacts batch time budget exceeded; falling back to user-attachments.',
        });
      }
      break;
    }
    const result = await publishImpl({
      owner,
      repo: repoName,
      pullNumber,
      name,
      html,
      commitOid,
      token: resolvedToken,
      apiBaseUrl,
      webBaseUrl,
      fetchImpl,
      timeoutMs: Math.min(20_000, remainingMs),
    });
    if (result?.ok) {
      const safeUrl = validateArtifactHtmlUrl(result.htmlUrl, { owner, repo: repoName, pullNumber, webBaseUrl });
      if (!safeUrl) {
        report.degraded.push({
          viewId: view.id, name, status: result.status ?? null, degradable: true, reason: 'invalid-html-url',
          diagnostic: 'PR Artifact htmlUrl failed origin/path validation; falling back to user-attachments.',
        });
        continue;
      }
      const entry = {
        viewId: view.id,
        name,
        id: result.id ?? null,
        number: result.number ?? null,
        htmlUrl: safeUrl,
        isPrimary,
        collapsed: Boolean(view.collapsed),
      };
      report.published.push(entry);
      report.byView.set(view.id, entry);
      continue;
    }
    const failure = {
      viewId: view.id,
      name,
      status: result?.status ?? null,
      degradable: Boolean(result?.degradable),
      stopBatch: Boolean(result?.stopBatch),
      retryAfterSeconds: result?.retryAfterSeconds ?? null,
      reason: result?.reason || 'unknown-error',
      diagnostic: result?.diagnostic || 'PR Artifact upload failed.',
    };
    report.degraded.push(failure);
    if (!failure.degradable) report.diagnostics.push(failure);
    if (failure.stopBatch || failure.status === 403 || failure.status === 404 || failure.status === 429) {
      const retryNote = failure.retryAfterSeconds != null ? ` (Retry-After: ${failure.retryAfterSeconds}s)` : '';
      for (const rest of candidates.slice(i + 1)) {
        report.degraded.push({
          viewId: rest.view.id,
          name: rest.name,
          status: failure.status,
          degradable: true,
          stopBatch: true,
          retryAfterSeconds: failure.retryAfterSeconds,
          reason: failure.reason,
          diagnostic: `Skipped after ${failure.reason}${failure.status ? ` (HTTP ${failure.status})` : ''}${retryNote}; falling back to user-attachments.`,
        });
      }
      break;
    }
  }
  return report;
}

export async function attachPrPack({
  pullRequest,
  receipt: receiptInput,
  target,
  repo,
  dryRun = false,
  allowStale = false,
  prArtifacts = 'auto',
  token,
  env = process.env,
  fetchImpl,
  execGhToken,
  publishPrArtifact: publishArtifactImpl = publishPrArtifact,
  apiBaseUrl,
  webBaseUrl,
  artifactBatchTimeoutMs = DEFAULT_ARTIFACT_BATCH_TIMEOUT_MS,
  ghBin = 'gh',
  gh = createGhExecutor({ binary: ghBin }),
  glab = createExecutor({ binary: 'glab' }),
}) {
  const { receiptPath, receipt, markdown } = loadReceipt(receiptInput);
  const reference = String(pullRequest ?? '').trim();
  if (!GITHUB_PR_URL.test(reference) && /^https:\/\/[^?#]+\/-\/merge_requests\//.test(reference)) {
    return attachGitLab({
      pullRequest: reference, repo, target, dryRun, allowStale, receiptPath, receipt, markdown, glab,
      attachments: checkAttachments(receipt.assets, 'gitlab'),
    });
  }
  const prArtifactsMode = normalizePrArtifactsMode(prArtifacts);
  target ??= 'body';
  if (!ATTACH_TARGETS.includes(target)) {
    fail('cli/unsupported-option', 'arguments', `Unknown --target "${target}". Expected body or comment.`, { supportedFixes: ['pass --target body|comment'] });
  }
  const parsed = parsePullRequest(pullRequest, repo);
  if (parsed.repo) checkRepository(receipt.repository, parsed.repo);
  const attachments = checkAttachments(receipt.assets, 'github');
  const steps = [];

  const version = parseGhVersion(runGh(gh, ['--version'], { stage: 'preflight', code: 'pr-attach/gh-unavailable', label: 'gh --version' }));
  if (!supportsAttach(version)) {
    fail('pr-attach/gh-version', 'preflight', `gh ${version ? version.join('.') : '(unknown version)'} does not support --attach; ${MIN_GH_VERSION.join('.')} or newer is required.`, {
      evidence: { version: version ? version.join('.') : null, required: MIN_GH_VERSION.join('.') },
      supportedFixes: ['upgrade GitHub CLI to 2.99.0 or newer'],
    });
  }
  runGh(gh, ['auth', 'status', '--hostname', 'github.com'], { stage: 'preflight', code: 'pr-attach/gh-auth', label: 'gh auth status' });
  steps.push({ step: 0, action: 'preflight', gh: version.join('.'), attachments: attachments.length });

  const repoArgs = parsed.repo ? ['--repo', `github.com/${parsed.repo}`] : [];
  const prJson = runGh(gh, ['pr', 'view', String(parsed.number), ...repoArgs, '--json', 'number,url,body,comments,headRefOid'], { stage: 'preflight', code: 'pr-attach/pr-unreadable', label: 'gh pr view' });
  let pr;
  try {
    pr = JSON.parse(prJson);
  } catch {
    fail('pr-attach/pr-unreadable', 'preflight', 'gh pr view did not return JSON.', { supportedFixes: ['check gh authentication and the PR reference'] });
  }
  const actualRepo = typeof pr?.url === 'string' ? GITHUB_PR_URL.exec(pr.url)?.[1] : undefined;
  const actualIdentity = actualRepo && githubRepositoryIdentity(actualRepo);
  if (pr?.url != null && (!actualIdentity || (parsed.repo && githubRepositoryIdentity(parsed.repo) !== actualIdentity))) {
    fail('pr-attach/repo-mismatch', 'preflight', 'gh pr view returned a URL outside the requested GitHub repository.', {
      supportedFixes: ['check the gh host and pass the canonical github.com pull request URL'],
    });
  }
  const resolvedRepo = actualRepo || parsed.repo;
  if (!resolvedRepo) fail('pr-attach/repo-unresolved', 'preflight', 'Could not determine the repository for the pull request.', { supportedFixes: ['pass --repo owner/name'] });
  checkRepository(receipt.repository, resolvedRepo);
  const isStalePack = Boolean(receipt.revisions?.headSha && receipt.revisions.headSha !== pr.headRefOid);
  const isUnpinnedReceipt = !COMMIT_OID_RE.test(String(receipt.revisions?.headSha ?? ''));
  if (isStalePack && !allowStale) {
    fail('pr-attach/head-sha-outdated', 'preflight', 'The build headSha does not match the current pull request head; rebuild against the latest pushed commit before attaching.', {
      evidence: { headSha: receipt.revisions.headSha, headRefOid: pr.headRefOid ?? null },
      supportedFixes: ['push the intended commit and rebuild against the current PR head', 'use --allow-stale only when attaching this older revision is intentional'],
    });
  }
  const originalBody = String(pr.body ?? '');
  const sticky = target === 'comment'
    ? (pr.comments || []).find((comment) => locatePackBlock(comment.body)) || null
    : null;
  const stickyId = sticky ? commentId(sticky) : null;
  const originalStickyBody = sticky ? String(sticky.body ?? '') : null;
  if (sticky && !stickyId) fail('pr-attach/comment-id-unresolved', 'preflight', `Could not derive the comment id from ${sticky.url}.`, { supportedFixes: ['pass --target body or delete the stale comment'] });
  steps.push({ step: 0, action: 'read-target', target, existingBlock: target === 'body' ? Boolean(locatePackBlock(originalBody)) : Boolean(sticky), ...(sticky ? { comment: { id: stickyId, url: sticky.url } } : {}) });

  const inspectedArtifacts = inspectPublishableViews(receipt, receiptPath, prArtifactsMode, {
    markdown,
    isStalePack,
    isUnpinnedReceipt,
  });
  const effectiveCandidates = inspectedArtifacts.candidates;
  const hasArtifactPlan = Boolean(effectiveCandidates.length || inspectedArtifacts.skipped.length);

  const planned = {
    schemaVersion: 1,
    ok: true,
    command: 'pr attach',
    dryRun,
    target,
    repo: resolvedRepo,
    pullRequest: { number: pr.number ?? parsed.number, url: pr.url ?? null },
    receipt: receiptPath,
    attachments: attachments.map((asset) => ({ id: asset.id, path: asset.path, bytes: asset.bytes, token: asset.token })),
  };
  if (dryRun) {
    const { reusedUrls, finalMarkdown } = preparePublication({
      body: target === 'body' ? originalBody : originalStickyBody, attachments, markdown, receipt, url: pr.url,
    });
    const preview = finalMarkdown(Object.fromEntries(attachments.map((asset) => [asset.id, reusedUrls[asset.id] || `<user-attachments:${asset.id}>`])));
    const dryRunArtifacts = hasArtifactPlan ? {
      prArtifacts: {
        mode: prArtifactsMode,
        stale: isStalePack,
        planned: effectiveCandidates.map((item) => ({
          viewId: item.view.id,
          name: item.name,
          bytes: item.bytes,
          sha256: item.sha256,
          isPrimary: item.isPrimary,
          collapsed: Boolean(item.view.collapsed),
          preserveStatic: inspectedArtifacts.preserveStaticViewIds.has(item.view.id),
          payloads: item.payloads,
          payloadScope: item.payloadScope,
        })),
        skipped: inspectedArtifacts.skipped,
      },
    } : {};
    return {
      ...planned,
      ...dryRunArtifacts,
      steps: [...steps, { step: 1, action: 'skipped', reason: 'dry-run' }, { step: 2, action: 'skipped', reason: 'dry-run' }],
      comment: sticky ? { id: stickyId, url: sticky.url } : null,
      assets: Object.fromEntries(attachments.map((asset) => [asset.path, null])),
      markdown: { sha256: sha256(preview), bytes: Buffer.byteLength(preview, 'utf8'), preview },
    };
  }

  const [owner, repoName] = resolvedRepo.split('/');
  const artifactReport = await publishPackPrArtifacts({
    mode: prArtifactsMode,
    candidates: effectiveCandidates,
    initialDegraded: inspectedArtifacts.skipped,
    owner,
    repoName,
    pullNumber: pr.number ?? parsed.number,
    commitOid: pr.headRefOid,
    token,
    env,
    ghBin,
    execGhToken,
    publishImpl: publishArtifactImpl,
    fetchImpl,
    apiBaseUrl,
    webBaseUrl,
    batchTimeoutMs: artifactBatchTimeoutMs,
  });
  const collapsedIds = new Set((receipt.views || []).filter((view) => view?.collapsed).map((view) => view.id));
  const skippedAttachments = [];
  const activeAttachments = [];
  for (const asset of attachments) {
    const canSkipStatic = Boolean(asset.view)
      && collapsedIds.has(asset.view)
      && !inspectedArtifacts.preserveStaticViewIds.has(asset.view)
      && inspectedArtifacts.slots.has(asset.view)
      && artifactReport.byView.has(asset.view);
    if (canSkipStatic) skippedAttachments.push(asset);
    else activeAttachments.push(asset);
  }
  const artifactMetadata = hasArtifactPlan ? {
    prArtifacts: {
      mode: artifactReport.mode,
      published: artifactReport.published,
      degraded: artifactReport.degraded,
      diagnostics: artifactReport.diagnostics,
      skippedAssets: skippedAttachments.map((asset) => asset.id),
    },
  } : {};
  if (hasArtifactPlan) {
    steps.push({
      step: 0,
      action: 'pr-artifacts',
      mode: artifactReport.mode,
      published: artifactReport.published.length,
      degraded: artifactReport.degraded.length,
      skippedAttachments: skippedAttachments.length,
    });
  }

  let effectiveMarkdown;
  try {
    effectiveMarkdown = applyPrArtifactLinks(markdown, {
      views: receipt.views || [],
      artifactsByView: artifactReport.byView,
      preserveStaticViewIds: inspectedArtifacts.preserveStaticViewIds,
      slots: inspectedArtifacts.slots,
    });
  } catch (error) {
    if (error.code === 'pr-pack/risk-verdict' || error.code === 'pr-pack/reserved-placeholder') {
      fail(error.code, 'write', error.message, {
        evidence: { ...(error.verdict ? { verdict: error.verdict } : {}), liveArtifacts: summarizeLiveArtifacts(artifactReport.published) },
        supportedFixes: ['remove disallowed text from the view title or id and rebuild'],
      });
    }
    throw error;
  }
  const { uploads, reusedUrls, finalMarkdown } = preparePublication({
    body: target === 'body' ? originalBody : originalStickyBody,
    attachments: activeAttachments,
    markdown: effectiveMarkdown,
    receipt,
    url: pr.url,
  });

  const liveArtifacts = summarizeLiveArtifacts(artifactReport.published);
  const attachFailureContext = (error, baseRollback) => {
    if (!(error instanceof PrPackError)) return;
    const rollback = liveArtifacts.length
      ? { ...(baseRollback || { restored: false }), liveArtifacts, artifactsRetained: true }
      : baseRollback;
    error.rollback = rollback;
    if (liveArtifacts.length) error.publishedArtifacts = liveArtifacts;
    error.diagnostics = error.diagnostics.map((entry) => ({
      ...entry,
      evidence: { ...(entry.evidence || {}), rollback, ...(liveArtifacts.length ? { liveArtifacts } : {}) },
    }));
  };

  const githubRepoArgs = ['--repo', `github.com/${resolvedRepo}`];
  const verifyTargetUnchanged = (expectedBody, { checkNewSticky = false } = {}) => {
    if (target === 'body') {
      const latest = parseGhJson(
        runGh(gh, ['pr', 'view', String(parsed.number), ...githubRepoArgs, '--json', 'body,headRefOid'], { stage: 'write', code: 'pr-attach/pr-unreadable', label: 'gh pr view' }),
        'write',
        'gh pr view',
      );
      if (!allowStale && latest.headRefOid && latest.headRefOid !== pr.headRefOid) {
        fail('pr-attach/concurrent-edit', 'write', 'The pull request head commit changed during attachment; aborting write.', {
          evidence: { originalHeadRefOid: pr.headRefOid, latestHeadRefOid: latest.headRefOid },
          supportedFixes: ['rebuild against the new PR head and retry'],
        });
      }
      if (String(latest.body ?? '') !== expectedBody) {
        fail('pr-attach/concurrent-edit', 'write', 'The pull request body changed during attachment; aborting write to avoid overwriting edits.', {
          supportedFixes: ['re-run archify pr attach against the updated pull request body'],
        });
      }
      return;
    }
    const latestPr = parseGhJson(
      runGh(gh, ['pr', 'view', String(parsed.number), ...githubRepoArgs, '--json', 'comments,headRefOid'], { stage: 'write', code: 'pr-attach/pr-unreadable', label: 'gh pr view' }),
      'write',
      'gh pr view',
    );
    if (!allowStale && latestPr.headRefOid && latestPr.headRefOid !== pr.headRefOid) {
      fail('pr-attach/concurrent-edit', 'write', 'The pull request head commit changed during attachment; aborting comment write.', {
        evidence: { originalHeadRefOid: pr.headRefOid, latestHeadRefOid: latestPr.headRefOid },
        supportedFixes: ['rebuild against the new PR head and retry'],
      });
    }
    if (sticky) {
      const latestComment = parseGhJson(
        runGh(gh, ['api', '-X', 'GET', `repos/${resolvedRepo}/issues/comments/${stickyId}`, '--hostname', 'github.com'], { stage: 'write', code: 'pr-attach/pr-unreadable', label: 'gh api GET comment' }),
        'write',
        'gh api GET comment',
      );
      if (String(latestComment.body ?? '') !== expectedBody) {
        fail('pr-attach/concurrent-edit', 'write', 'The sticky PR comment changed during attachment; aborting write to avoid overwriting edits.', {
          supportedFixes: ['re-run archify pr attach against the updated comment'],
        });
      }
      return;
    }
    if (checkNewSticky) {
      const concurrentSticky = (latestPr.comments || []).find((comment) => locatePackBlock(comment.body));
      if (concurrentSticky) {
        fail('pr-attach/concurrent-edit', 'write', 'Another Archify sticky comment appeared during attachment; aborting to avoid creating a duplicate comment.', {
          supportedFixes: ['re-run archify pr attach to update the existing sticky comment'],
        });
      }
    }
  };
  const upload = (command, prepareBody, onUploaded) => withStagedAttachments(uploads, (staged) => {
    const attachArgs = staged.flatMap((asset) => ['--attach', portableAttachmentPath(asset.path)]);
    const output = runGh(gh, ['pr', command, String(parsed.number), ...githubRepoArgs, '--body-file', '-', ...attachArgs],
      { input: prepareBody(tokenBlock(staged)), stage: 'upload', code: 'pr-attach/upload-failed', label: `gh pr ${command} --attach` });
    onUploaded?.(output);
  });
  const ghApiArgs = (method, route) => ['api', '-X', method, route, '--hostname', 'github.com'];
  const ghApi = (method, route, body) => runGh(gh, [...ghApiArgs(method, route), ...(body === undefined ? [] : ['--input', '-'])], { input: body === undefined ? undefined : JSON.stringify(body), stage: 'write', label: `gh api ${method} ${route}` });

  if (target === 'body') {
    let modified = false;
    let phase = 'init';
    let lastSentBody = originalBody;
    let lastObservedBody = originalBody;
    let stagedUploads = [];
    const restore = (error) => {
      if (!modified) return null;
      const checkRes = gh({ args: ['pr', 'view', String(parsed.number), ...githubRepoArgs, '--json', 'body'] });
      if (checkRes.status !== 0) {
        return { restored: false, status: checkRes.status, reason: 'rollback-check-failed', stderr: (checkRes.stderr || '').trim() || 'Could not re-read PR body before rollback.' };
      }
      let currentBody;
      try {
        currentBody = String(JSON.parse(checkRes.stdout).body ?? '');
      } catch {
        return { restored: false, status: null, reason: 'rollback-check-failed', stderr: 'gh pr view returned invalid JSON before rollback.' };
      }
      if (currentBody === originalBody) return { restored: true, status: 0, stderr: '' };
      const matchesOwned = currentBody === lastSentBody
        || currentBody === lastObservedBody
        || matchesExpectedAttachmentBody(currentBody, lastSentBody, stagedUploads);
      if (!matchesOwned) {
        return { restored: false, status: null, reason: 'concurrent-edit', stderr: 'Skipped rollback because the PR body changed concurrently.' };
      }
      const result = gh({ args: ['pr', 'edit', String(parsed.number), ...githubRepoArgs, '--body-file', '-'], input: originalBody });
      return { restored: result.status === 0, status: result.status, stderr: (result.stderr || '').trim() };
    };
    try {
      let urls = reusedUrls;
      let expectedBody = originalBody;
      if (uploads.length) {
        if (hasArtifactPlan) verifyTargetUnchanged(originalBody);
        phase = 'upload';
        stagedUploads = uploads;
        await upload('edit', (block) => {
          modified = true;
          lastSentBody = replacePackBlock(originalBody, block);
          lastObservedBody = lastSentBody;
          return lastSentBody;
        });
        expectedBody = lastSentBody;
        steps.push({ step: 1, action: 'upload', attachments: uploads.length, reused: activeAttachments.length - uploads.length });
        phase = 'map';
        const uploaded = parseGhJson(
          runGh(gh, ['pr', 'view', String(parsed.number), ...githubRepoArgs, '--json', 'body'], { stage: 'map', code: 'pr-attach/pr-unreadable', label: 'gh pr view' }),
          'map',
          'gh pr view',
        );
        const observedBody = String(uploaded.body ?? '');
        if (!matchesExpectedAttachmentBody(observedBody, lastSentBody, stagedUploads)) {
          fail('pr-attach/concurrent-edit', 'map', 'The pull request body changed before asset URL mapping; aborting to avoid overwriting edits.', {
            supportedFixes: ['re-run archify pr attach against the updated pull request body'],
          });
        }
        lastObservedBody = observedBody;
        urls = { ...reusedUrls, ...uploadedAssetUrls(uploaded.body, uploads) };
        expectedBody = lastObservedBody;
      } else {
        steps.push({ step: 1, action: 'skipped', reason: 'assets-unchanged', reused: activeAttachments.length });
      }
      phase = 'pre-final';
      if (uploads.length) {
        const latest = parseGhJson(
          runGh(gh, ['pr', 'view', String(parsed.number), ...githubRepoArgs, '--json', 'body,headRefOid'], { stage: 'write', code: 'pr-attach/pr-unreadable', label: 'gh pr view' }),
          'write',
          'gh pr view',
        );
        if (!allowStale && latest.headRefOid && latest.headRefOid !== pr.headRefOid) {
          fail('pr-attach/concurrent-edit', 'write', 'The pull request head commit changed during attachment; aborting write.', {
            evidence: { originalHeadRefOid: pr.headRefOid, latestHeadRefOid: latest.headRefOid },
            supportedFixes: ['rebuild against the new PR head and retry'],
          });
        }
        const latestBody = String(latest.body ?? '');
        if (latestBody !== expectedBody) {
          fail('pr-attach/concurrent-edit', 'write', 'The pull request body changed between SVG upload and final write; aborting to avoid overwriting edits.', {
            supportedFixes: ['re-run archify pr attach against the updated pull request body'],
          });
        }
      } else {
        verifyTargetUnchanged(originalBody);
      }
      const finalBlock = finalMarkdown(urls);
      const finalBody = replacePackBlock(originalBody, finalBlock);
      phase = 'final-write';
      modified = true;
      lastSentBody = finalBody;
      runGh(gh, ['pr', 'edit', String(parsed.number), ...githubRepoArgs, '--body-file', '-'], { input: finalBody, stage: 'write', code: 'pr-attach/write-failed', label: 'gh pr edit' });
      steps.push({ step: 2, action: 'write', mapped: Object.keys(urls).length });
      return {
        ...planned,
        ...artifactMetadata,
        steps,
        comment: null,
        assets: Object.fromEntries(activeAttachments.map((asset) => [asset.path, urls[asset.id]])),
        markdown: { sha256: sha256(finalBlock), bytes: Buffer.byteLength(finalBlock, 'utf8'), bodySha256: sha256(finalBody) },
      };
    } catch (error) {
      attachFailureContext(error, restore(error));
      throw error;
    }
  }

  // Legacy / Fallback: `gh >= 2.99.0 --attach` via a temporary comment that is
  // patched or deleted after mapping `user-attachments` URLs. Kept for packs
  // with PR Artifacts disabled/unavailable/degraded and as parity for GitLab.
  let tempCommentId = null;
  let tempCommentModifiedByHuman = false;
  let sentCommentBlock = '';
  let mappedTempCommentBody = null;
  let finalTempCommentBody = null;
  const isOwnedTempComment = (body) => {
    if (finalTempCommentBody !== null && body === finalTempCommentBody) return true;
    if (mappedTempCommentBody !== null && body === mappedTempCommentBody) return true;
    return Boolean(sentCommentBlock) && (body === sentCommentBlock || matchesExpectedAttachmentBody(body, sentCommentBlock, uploads));
  };
  const rollback = () => {
    if (tempCommentId === null || tempCommentModifiedByHuman) return null;
    const checkRes = gh({ args: ghApiArgs('GET', `repos/${resolvedRepo}/issues/comments/${tempCommentId}`) });
    if (checkRes.status !== 0) {
      return { deletedComment: null, status: checkRes.status, reason: 'rollback-check-failed', stderr: (checkRes.stderr || '').trim() || 'Could not re-read temporary comment before rollback.' };
    }
    let currentBody;
    try {
      currentBody = String(JSON.parse(checkRes.stdout).body ?? '');
    } catch {
      return { deletedComment: null, status: null, reason: 'rollback-check-failed', stderr: 'gh api GET comment returned invalid JSON before rollback.' };
    }
    if (!isOwnedTempComment(currentBody)) {
      return { deletedComment: null, status: null, reason: 'concurrent-edit', stderr: 'Skipped deleting temporary comment because it changed concurrently.' };
    }
    const result = gh({ args: ghApiArgs('DELETE', `repos/${resolvedRepo}/issues/comments/${tempCommentId}`) });
    return { deletedComment: result.status === 0 ? tempCommentId : null, status: result.status, stderr: (result.stderr || '').trim() };
  };
  try {
    let urls = reusedUrls;
    let createdUrl = '';
    if (uploads.length) {
      verifyTargetUnchanged(originalStickyBody, { checkNewSticky: !sticky });
      await upload('comment', (block) => {
        sentCommentBlock = block;
        return block;
      }, (created) => {
        createdUrl = created.trim().split('\n').find((line) => /#issuecomment-\d+$/.test(line)) || '';
        tempCommentId = commentId({ url: createdUrl });
        if (tempCommentId === null) {
          fail('pr-attach/comment-id-unresolved', 'upload', `gh pr comment did not return a comment URL: ${created.trim() || 'no output'}`, { supportedFixes: ['upgrade gh or retry'] });
        }
      });
      steps.push({ step: 1, action: 'upload', comment: { id: tempCommentId, url: createdUrl }, attachments: uploads.length, reused: activeAttachments.length - uploads.length });
      const uploaded = parseGhJson(ghApi('GET', `repos/${resolvedRepo}/issues/comments/${tempCommentId}`), 'map', 'gh api GET comment');
      if (!matchesExpectedAttachmentBody(uploaded.body, sentCommentBlock, uploads)) {
        tempCommentModifiedByHuman = true;
        fail('pr-attach/concurrent-edit', 'map', 'The temporary upload comment changed before asset URL mapping; aborting to avoid overwriting edits.', {
          supportedFixes: ['inspect the pull request comments and retry'],
        });
      }
      mappedTempCommentBody = String(uploaded.body ?? '');
      urls = { ...reusedUrls, ...uploadedAssetUrls(uploaded.body, uploads) };
    } else {
      steps.push({ step: 1, action: 'skipped', reason: 'assets-unchanged', reused: activeAttachments.length });
    }
    verifyTargetUnchanged(originalStickyBody, { checkNewSticky: !sticky && tempCommentId === null });
    const finalBlock = finalMarkdown(urls);
    let finalComment;
    if (sticky) {
      const finalBody = replacePackBlock(originalStickyBody, finalBlock);
      ghApi('PATCH', `repos/${resolvedRepo}/issues/comments/${stickyId}`, { body: finalBody });
      if (tempCommentId !== null) {
        const latestTemp = parseGhJson(ghApi('GET', `repos/${resolvedRepo}/issues/comments/${tempCommentId}`), 'write', 'gh api GET comment');
        if (isOwnedTempComment(String(latestTemp.body ?? ''))) {
          ghApi('DELETE', `repos/${resolvedRepo}/issues/comments/${tempCommentId}`);
        }
      }
      tempCommentId = null;
      finalComment = { id: stickyId, url: sticky.url, bodySha256: sha256(finalBody) };
    } else {
      if (tempCommentId === null) {
        createdUrl = runGh(gh, ['pr', 'comment', String(parsed.number), ...githubRepoArgs, '--body-file', '-'], { input: finalBlock, stage: 'write', code: 'pr-attach/write-failed', label: 'gh pr comment' }).trim();
        tempCommentId = commentId({ url: createdUrl });
        if (tempCommentId === null) fail('pr-attach/comment-id-unresolved', 'write', 'gh pr comment did not return a comment URL.', { supportedFixes: ['inspect the pull request comments before retrying'] });
      } else {
        const latestTemp = parseGhJson(ghApi('GET', `repos/${resolvedRepo}/issues/comments/${tempCommentId}`), 'write', 'gh api GET comment');
        if (!isOwnedTempComment(String(latestTemp.body ?? ''))) {
          tempCommentModifiedByHuman = true;
          fail('pr-attach/concurrent-edit', 'write', 'The temporary upload comment changed before final write; aborting to avoid overwriting edits.', {
            supportedFixes: ['inspect the pull request comments and retry'],
          });
        }
        finalTempCommentBody = finalBlock;
        ghApi('PATCH', `repos/${resolvedRepo}/issues/comments/${tempCommentId}`, { body: finalBlock });
      }
      finalComment = { id: tempCommentId, url: createdUrl, bodySha256: sha256(finalBlock) };
      tempCommentId = null;
    }
    steps.push({ step: 2, action: 'write', mapped: Object.keys(urls).length, comment: { id: finalComment.id, url: finalComment.url } });
    return {
      ...planned,
      ...artifactMetadata,
      steps,
      comment: finalComment,
      assets: Object.fromEntries(activeAttachments.map((asset) => [asset.path, urls[asset.id]])),
      markdown: { sha256: sha256(finalBlock), bytes: Buffer.byteLength(finalBlock, 'utf8'), bodySha256: finalComment.bodySha256 },
    };
  } catch (error) {
    attachFailureContext(error, rollback());
    throw error;
  }
}
