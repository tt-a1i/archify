import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const MAX_ARTIFACT_NAME_LENGTH = 231;
const MAX_ERROR_BODY_BYTES = 64 * 1024;
const MAX_DIAGNOSTIC_LENGTH = 300;
const MAX_API_ERRORS = 5;
const API_VERSION = '2022-11-28';
const USER_AGENT = 'archify';
const DEFAULT_API_BASE_URL = 'https://api.github.com';
const DEFAULT_WEB_BASE_URL = 'https://github.com';
const DEFAULT_GH_HOSTNAME = 'github.com';
const DEFAULT_CI_COMMENT_ID = 'architecture';

const SAFE_NAME_RE = /^[A-Za-z0-9._-]+$/;
const EDGE_ALNUM_RE = /^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/;
const SAFE_REPO_SEGMENT_RE = /^[A-Za-z0-9._-]+$/;
const SAFE_HOSTNAME_RE = /^[A-Za-z0-9.-]+$/;
const PURE_DIGITS_RE = /^\d+$/;
const CANONICAL_POSITIVE_INT_RE = /^[1-9]\d*$/;
const COMMIT_OID_RE = /^[0-9a-f]{40}$/i;
const CONTROL_OR_WHITESPACE_RE = /[\u0000-\u001f\u007f\s]/;
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const FORBIDDEN_NAME_PUNCT_RE = /[\\/?#%]/;
const URL_UNSAFE_CHARS_RE = /[\u0000-\u0020\u007f\\()]/;
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

const TYPE_CONFLICT_RE =
  /\btype\b.*\b(?:immutable|cannot be changed|can't be changed|mismatch|different type|already exists|conflict)\b|\b(?:immutable|cannot change|different type|already exists|conflict)\b.*\btype\b|\bembedded_html\b.*\b(?:immutable|mismatch|already exists|conflict)\b|\bartifact type\b/i;
const SIZE_LIMIT_RE =
  /\b(?:too large|too long|exceeds?\s+(?:the\s+)?(?:max(?:imum)?\s+)?(?:size|length|limit)|(?:size|length)\s+(?:limit|exceeded)|(?:body|artifact)\s+(?:is\s+)?(?:too\s+(?:large|long)|(?:size|length)\s+exceeds?|exceeds?)|max(?:imum)?\s+(?:size|length|bytes?)|\d+\s*bytes?\s+(?:limit|max(?:imum)?)|exceeds?\s+\d+\s*bytes?)\b/i;
const STRUCTURED_SIZE_CODES = new Set(['too_long', 'too_large', 'size_exceeded']);
const STRUCTURED_TYPE_CODES = new Set(['immutable', 'conflict', 'already_exists', 'invalid']);
const ALLOWED_ERROR_FIELDS = new Set(['body', 'type', 'name', 'commit_oid', 'artifact']);
const ALLOWED_ERROR_CODES = new Set([
  'missing',
  'missing_field',
  'invalid',
  'already_exists',
  'unprocessable',
  'too_long',
  'too_large',
  'size_exceeded',
  'immutable',
  'conflict',
  'custom',
]);
const ALLOWED_TRANSPORT_CODES = new Set([
  'ECONNREFUSED',
  'ETIMEDOUT',
  'ENOTFOUND',
  'ECONNRESET',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EPIPE',
  'ABORT_ERR',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
  'UND_ERR_SOCKET',
]);

function safeTransportCode(error) {
  try {
    const direct = typeof error?.code === 'string' ? error.code : '';
    if (ALLOWED_TRANSPORT_CODES.has(direct)) return direct;
    const cause = typeof error?.cause?.code === 'string' ? error.cause.code : '';
    if (ALLOWED_TRANSPORT_CODES.has(cause)) return cause;
  } catch {
    // Ignore hostile error getters.
  }
  return '';
}

function safeErrorName(error) {
  try {
    return typeof error?.name === 'string' ? error.name : '';
  } catch {
    return '';
  }
}

function parseCanonicalPositiveIntegerSegment(segment) {
  if (typeof segment !== 'string' || !CANONICAL_POSITIVE_INT_RE.test(segment)) {
    return null;
  }
  const value = Number(segment);
  if (!Number.isSafeInteger(value) || value < 1 || String(value) !== segment) {
    return null;
  }
  return value;
}

function isSafeRepoSegment(value) {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value !== '.' &&
    value !== '..' &&
    SAFE_REPO_SEGMENT_RE.test(value)
  );
}

function isPositiveSafeInteger(value) {
  return Number.isSafeInteger(value) && value >= 1;
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function safeEncodeURIComponent(value) {
  try {
    return encodeURIComponent(String(value));
  } catch {
    return '';
  }
}

function shortHash(value) {
  return createHash('sha256').update(String(value)).digest('hex').slice(0, 6);
}

function redactToken(text, token) {
  let clean = String(text ?? '').replace(/[\r\n\t]+/g, ' ').trim();
  if (typeof token === 'string' && token.length > 0) {
    clean = clean.split(token).join('[REDACTED]');
    const encoded = safeEncodeURIComponent(token);
    if (encoded && encoded !== token) {
      clean = clean.replace(new RegExp(escapeRegExp(encoded), 'gi'), '[REDACTED]');
    }
  }
  if (clean.length > MAX_DIAGNOSTIC_LENGTH) {
    return `${clean.slice(0, MAX_DIAGNOSTIC_LENGTH - 3)}...`;
  }
  return clean;
}

function sanitizeNameFragment(raw) {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/\.{2,}/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '');
}

/**
 * Produce a collision-resistant, boundary-safe lowercase name segment.
 *
 * Clean inputs (differing only in ASCII case or surrounding whitespace) stay
 * unchanged for readability. Any character folding, delimiter stripping, or
 * truncation appends a deterministic `-<6hex>` SHA-256 suffix of the raw value
 * so distinct logical IDs such as `flow` and `flow-` never collide.
 */
function formatStableSegment(
  raw,
  maxLength,
  { allowPureDigits = false, numericPrefix = 'view-', emptyFallback = '' } = {},
) {
  const rawStr = String(raw ?? '');
  const trimmedLower = rawStr.trim().toLowerCase();
  if (!trimmedLower) return emptyFallback;

  const sanitized = sanitizeNameFragment(rawStr);
  if (!sanitized) return emptyFallback;

  const changed = sanitized !== trimmedLower;
  let base = sanitized;
  if (!allowPureDigits && PURE_DIGITS_RE.test(base)) {
    base = `${numericPrefix}${base}`;
  }

  const needsHash = changed || base.length > maxLength;
  if (!needsHash) return base;

  const hash = shortHash(rawStr);
  const hashSuffix = `-${hash}`;
  const budget = Math.max(0, maxLength - hashSuffix.length);
  const head = budget > 0 ? base.slice(0, budget).replace(/[^a-z0-9]+$/g, '') : '';
  if (!head) {
    const bare = allowPureDigits ? hash : `v-${hash}`;
    return bare.slice(0, maxLength);
  }
  return `${head}${hashSuffix}`;
}

function parseBaseUrl(value, { allowLoopbackHttp = false } = {}) {
  if (typeof value !== 'string' || !value || URL_UNSAFE_CHARS_RE.test(value)) {
    return null;
  }
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    return null;
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    return null;
  }
  const isHttps = parsed.protocol === 'https:';
  const isAllowedHttp =
    allowLoopbackHttp &&
    parsed.protocol === 'http:' &&
    LOOPBACK_HOSTS.has(parsed.hostname);
  if (!isHttps && !isAllowedHttp) {
    return null;
  }
  return parsed;
}

/**
 * Validate a GitHub Pull Request Artifact name.
 *
 * Rejects empty strings, names longer than 231 characters, control characters,
 * whitespace, `/`, `\`, `?`, `#`, `%`, leading `.`, `..`, non-URL-safe
 * characters, non-alphanumeric leading/trailing characters (such as trailing
 * `_`, `-`, or `.`), and purely numeric ASCII strings (which collide with
 * GitHub's numeric artifact ID route).
 *
 * @param {unknown} name
 * @returns {{ ok: true, name: string } | { ok: false, reason: string }}
 */
export function validateArtifactName(name) {
  if (typeof name !== 'string' || name.length === 0) {
    return { ok: false, reason: 'Artifact name must be a non-empty string.' };
  }
  if (name.length > MAX_ARTIFACT_NAME_LENGTH) {
    return {
      ok: false,
      reason: `Artifact name must be at most ${MAX_ARTIFACT_NAME_LENGTH} characters.`,
    };
  }
  if (CONTROL_OR_WHITESPACE_RE.test(name)) {
    return {
      ok: false,
      reason: 'Artifact name must not contain control characters or whitespace.',
    };
  }
  if (FORBIDDEN_NAME_PUNCT_RE.test(name)) {
    return {
      ok: false,
      reason: 'Artifact name must not contain "/", "\\", "?", "#", or "%".',
    };
  }
  if (name.startsWith('.')) {
    return { ok: false, reason: 'Artifact name must not start with ".".' };
  }
  if (name.includes('..')) {
    return { ok: false, reason: 'Artifact name must not contain "..".' };
  }
  if (!SAFE_NAME_RE.test(name)) {
    return {
      ok: false,
      reason: 'Artifact name may only contain ASCII letters, digits, ".", "_", and "-".',
    };
  }
  if (!EDGE_ALNUM_RE.test(name)) {
    return {
      ok: false,
      reason: 'Artifact name must start and end with an ASCII letter or digit.',
    };
  }
  if (PURE_DIGITS_RE.test(name)) {
    return { ok: false, reason: 'Artifact name must not be purely numeric.' };
  }
  return { ok: true, name };
}

/**
 * Normalize an arbitrary viewId/commentId into a valid, stable, readable
 * GitHub PR Artifact name of at most 231 characters.
 *
 * Clean identifiers keep their readable form. Lossy normalization (folded
 * characters, stripped trailing `_`/`-`/`.`, or truncation) appends a short
 * deterministic `-<6hex>` hash suffix to avoid collisions.
 *
 * @param {unknown} raw
 * @param {string} [fallback='archify-artifact']
 * @returns {string}
 */
export function normalizeArtifactName(raw, fallback = 'archify-artifact') {
  const normalizedFallback = (() => {
    const candidate = formatStableSegment(fallback, MAX_ARTIFACT_NAME_LENGTH, {
      allowPureDigits: false,
      numericPrefix: 'view-',
      emptyFallback: 'archify-artifact',
    });
    return validateArtifactName(candidate).ok ? candidate : 'archify-artifact';
  })();

  const value = formatStableSegment(raw, MAX_ARTIFACT_NAME_LENGTH, {
    allowPureDigits: false,
    numericPrefix: 'view-',
    emptyFallback: '',
  });
  if (!value) return normalizedFallback;
  return validateArtifactName(value).ok ? value : normalizedFallback;
}

/**
 * Build the artifact name for a GitHub Action CI delta report.
 *
 * Isolates default runs from custom `comment-id` runs and isolates multi-diagram
 * indices from comment IDs:
 * - Default (empty or exact `'architecture'`): single `'archify-delta'`,
 *   multi-diagram `'archify-delta-<index + 1>'`
 * - Any non-empty custom `commentId` (including `'_'`, `'.'`, `'API'`, `'api-1'`):
 *   never falls back to `'archify-delta'`; emits
 *   `'archify-delta-id-<sanitized|custom>-<6hex(rawCommentId)>'` and appends
 *   `'-d<index + 1>'` when `total > 1`.
 *
 * @param {{ commentId?: string, index?: number, total?: number }} [options]
 * @returns {string}
 */
export function buildCiArtifactName({ commentId = '', index = 0, total = 1 } = {}) {
  const rawCommentId = String(commentId ?? '');
  const trimmed = rawCommentId.trim();
  const isDefault = trimmed === '' || trimmed === DEFAULT_CI_COMMENT_ID;

  const totalCount = Number.isFinite(Number(total)) ? Math.floor(Number(total)) : 1;
  const safeIndex = Number.isFinite(Number(index)) ? Math.max(0, Math.floor(Number(index))) : 0;

  if (isDefault) {
    const suffix = totalCount > 1 ? `-${safeIndex + 1}` : '';
    return `archify-delta${suffix}`;
  }

  const prefix = 'archify-delta-id-';
  const hashSuffix = `-${shortHash(rawCommentId)}`;
  const indexSuffix = totalCount > 1 ? `-d${safeIndex + 1}` : '';
  const maxBodyLength = Math.max(
    1,
    MAX_ARTIFACT_NAME_LENGTH - prefix.length - hashSuffix.length - indexSuffix.length,
  );
  const sanitized = sanitizeNameFragment(trimmed) || 'custom';
  const body = sanitized.slice(0, maxBodyLength).replace(/[^a-z0-9]+$/g, '') || 'custom';
  const candidate = `${prefix}${body}${hashSuffix}${indexSuffix}`;
  const checked = validateArtifactName(candidate);
  return checked.ok ? checked.name : `archify-delta-id-custom${hashSuffix}${indexSuffix}`;
}

/**
 * Build the artifact name for an Archify PR pack view.
 *
 * - Primary walkthrough (`isPrimary: true`): `'archify-walkthrough'`
 * - Secondary view: `'archify-pr-<sanitizedViewId>'`
 *
 * @param {{ viewId?: string, isPrimary?: boolean }} [options]
 * @returns {string}
 */
export function buildPrPackArtifactName({ viewId, isPrimary = false } = {}) {
  if (isPrimary) return 'archify-walkthrough';
  const prefix = 'archify-pr-';
  const fragment = formatStableSegment(viewId, MAX_ARTIFACT_NAME_LENGTH - prefix.length, {
    allowPureDigits: true,
    emptyFallback: 'view',
  });
  const candidate = `${prefix}${fragment || 'view'}`;
  const checked = validateArtifactName(candidate);
  return checked.ok ? checked.name : 'archify-pr-view';
}

/**
 * Strictly validate a GitHub PR Artifact `html_url` (or same-origin fallback).
 *
 * Requires matching origin with `webBaseUrl` (default `https://github.com`),
 * canonical numeric path `/${owner}/${repo}/pull/${pullNumber}/artifacts/${digits}`,
 * and forbids any query string, fragment, credentials, control chars,
 * whitespace, newlines, backslashes, parentheses, or traversal sequences.
 *
 * @param {unknown} url
 * @param {{ owner: string, repo: string, pullNumber: number, webBaseUrl?: string }} target
 * @returns {string | null}
 */
export function validateArtifactHtmlUrl(
  url,
  { owner, repo, pullNumber, webBaseUrl = DEFAULT_WEB_BASE_URL } = {},
) {
  if (typeof url !== 'string' || !url || URL_UNSAFE_CHARS_RE.test(url)) {
    return null;
  }
  if (url.includes('?') || url.includes('#')) {
    return null;
  }
  if (!isSafeRepoSegment(owner) || !isSafeRepoSegment(repo) || !isPositiveSafeInteger(pullNumber)) {
    return null;
  }
  const base = parseBaseUrl(webBaseUrl, { allowLoopbackHttp: true });
  if (!base) return null;

  if (url.includes('/..') || url.includes('../')) return null;

  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) return null;
  if (parsed.origin !== base.origin) return null;

  const expectedPrefix = `/${owner}/${repo}/pull/${pullNumber}/artifacts/`;
  if (!parsed.pathname.toLowerCase().startsWith(expectedPrefix.toLowerCase())) {
    return null;
  }
  const segment = parsed.pathname.slice(expectedPrefix.length);
  if (parseCanonicalPositiveIntegerSegment(segment) === null) {
    return null;
  }
  if (parsed.href.length > 2048 || URL_UNSAFE_CHARS_RE.test(parsed.href)) {
    return null;
  }
  return parsed.href;
}

function sanitizeTokenCandidate(value) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed || CONTROL_CHAR_RE.test(trimmed) || /\s/.test(trimmed)) {
    return '';
  }
  return trimmed;
}

/**
 * Resolve a GitHub token without throwing or leaking secrets.
 *
 * Precedence (aligned with `gh` CLI):
 * 1. Explicit `token`
 * 2. `env.ARCHIFY_GITHUB_TOKEN`
 * 3. `env.GH_TOKEN`
 * 4. `env.GITHUB_TOKEN`
 * 5. `<ghBin> auth token --hostname <hostname>` (only when `allowGhCli === true`)
 *
 * @param {{
 *   token?: string,
 *   env?: NodeJS.ProcessEnv,
 *   hostname?: string,
 *   ghBin?: string,
 *   allowGhCli?: boolean,
 *   execGhToken?: (hostname: string) => string,
 * }} [options]
 * @returns {string}
 */
export function resolveGithubToken({
  token = '',
  env = process.env,
  hostname = DEFAULT_GH_HOSTNAME,
  ghBin = 'gh',
  allowGhCli = false,
  execGhToken,
} = {}) {
  const explicit = sanitizeTokenCandidate(token);
  if (explicit) return explicit;

  const archifyEnv = sanitizeTokenCandidate(env?.ARCHIFY_GITHUB_TOKEN);
  if (archifyEnv) return archifyEnv;

  const ghEnv = sanitizeTokenCandidate(env?.GH_TOKEN);
  if (ghEnv) return ghEnv;

  const githubEnv = sanitizeTokenCandidate(env?.GITHUB_TOKEN);
  if (githubEnv) return githubEnv;

  if (!allowGhCli) return '';

  const safeHostname = typeof hostname === 'string' ? hostname.trim() : '';
  if (!safeHostname || !SAFE_HOSTNAME_RE.test(safeHostname) || safeHostname.startsWith('-')) {
    return '';
  }

  const safeGhBin = typeof ghBin === 'string' ? ghBin.trim() : '';
  if (!safeGhBin || CONTROL_CHAR_RE.test(safeGhBin)) {
    return '';
  }

  try {
    const raw =
      typeof execGhToken === 'function'
        ? execGhToken(safeHostname)
        : execFileSync(safeGhBin, ['auth', 'token', '--hostname', safeHostname], {
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore'],
            timeout: 5_000,
            env: env ?? process.env,
          });
    return sanitizeTokenCandidate(raw);
  } catch {
    return '';
  }
}

async function readBoundedText(response, maxBytes = MAX_ERROR_BODY_BYTES) {
  const reader = response?.body?.getReader?.();
  if (!reader) return '';
  const chunks = [];
  let totalBytes = 0;
  try {
    while (totalBytes < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!(value instanceof Uint8Array) || value.byteLength === 0) continue;
      const remaining = maxBytes - totalBytes;
      const slice = value.byteLength > remaining ? value.subarray(0, remaining) : value;
      chunks.push(slice);
      totalBytes += slice.byteLength;
      if (value.byteLength >= remaining) break;
    }
  } catch {
    return '';
  } finally {
    try {
      Promise.resolve(reader.cancel()).catch(() => {});
    } catch {
      // Best-effort non-blocking cancellation.
    }
  }
  if (chunks.length === 0) return '';
  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(merged);
}

function extractApiInfo(rawText) {
  if (!rawText) return { message: '', errors: [] };
  try {
    const parsed = JSON.parse(rawText);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { message: '', errors: [] };
    }
    const message = typeof parsed.message === 'string' ? parsed.message.trim() : '';
    const errors = [];
    if (Array.isArray(parsed.errors)) {
      for (const entry of parsed.errors.slice(0, MAX_API_ERRORS)) {
        if (typeof entry === 'string' && entry.trim()) {
          errors.push({ field: '', code: '', message: entry.trim() });
        } else if (entry && typeof entry === 'object') {
          errors.push({
            field: typeof entry.field === 'string' ? entry.field.trim().toLowerCase() : '',
            code: typeof entry.code === 'string' ? entry.code.trim().toLowerCase() : '',
            message: typeof entry.message === 'string' ? entry.message.trim() : '',
          });
        }
      }
    }
    return { message, errors };
  } catch {
    // Do not echo arbitrary non-JSON response text into diagnostics.
    return { message: '', errors: [] };
  }
}

function formatApiSummary(info) {
  const parts = [];
  if (info.message) parts.push(info.message);
  for (const entry of info.errors) {
    const detail = [entry.field, entry.code, entry.message].filter(Boolean).join(' ');
    if (detail) parts.push(detail);
  }
  return parts.join('; ');
}

function formatSafeErrorTags(info) {
  const tags = [];
  for (const entry of info.errors) {
    const field = ALLOWED_ERROR_FIELDS.has(entry.field) ? entry.field : '';
    const code = ALLOWED_ERROR_CODES.has(entry.code) ? entry.code : '';
    if (field && code) tags.push(`${field}:${code}`);
    else if (code) tags.push(code);
    else if (field) tags.push(field);
  }
  return tags.length > 0 ? ` [${tags.join(', ')}]` : '';
}

function parseRetryAfterSeconds(headers) {
  let raw;
  try {
    raw = headers?.get?.('retry-after');
  } catch {
    return null;
  }
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (PURE_DIGITS_RE.test(trimmed)) {
    const seconds = Number(trimmed);
    return Number.isSafeInteger(seconds) && seconds >= 0 ? seconds : null;
  }
  const timestamp = Date.parse(trimmed);
  if (!Number.isFinite(timestamp)) return null;
  return Math.max(0, Math.ceil((timestamp - Date.now()) / 1000));
}

function isStructuredTypeConflict(info, combinedText) {
  const structured = info.errors.some(
    (entry) =>
      entry.field === 'type' &&
      (STRUCTURED_TYPE_CODES.has(entry.code) || TYPE_CONFLICT_RE.test(entry.message)),
  );
  return structured || TYPE_CONFLICT_RE.test(combinedText);
}

function isStructuredSizeLimit(info, combinedText) {
  if (
    info.errors.some(
      (entry) =>
        entry.field === 'body' &&
        (STRUCTURED_SIZE_CODES.has(entry.code) || SIZE_LIMIT_RE.test(entry.message)),
    )
  ) {
    return true;
  }
  const hasExplicitNonBodyField = info.errors.some(
    (entry) => entry.field && entry.field !== 'body',
  );
  if (hasExplicitNonBodyField) {
    return false;
  }
  return SIZE_LIMIT_RE.test(combinedText);
}

function classifyHttpFailure(status, info, name, headers) {
  const combined = formatApiSummary(info);
  const tags = formatSafeErrorTags(info);

  if (status === 403) {
    return {
      ok: false,
      status,
      name,
      degradable: true,
      stopBatch: true,
      reason: 'forbidden',
      diagnostic: `GitHub PR Artifacts returned HTTP 403 (forbidden)${tags}`,
    };
  }
  if (status === 404) {
    return {
      ok: false,
      status,
      name,
      degradable: true,
      stopBatch: true,
      reason: 'not-found',
      diagnostic: `GitHub PR Artifacts returned HTTP 404 (not-found)${tags}`,
    };
  }
  if (status === 429) {
    return {
      ok: false,
      status,
      name,
      degradable: true,
      stopBatch: true,
      retryAfterSeconds: parseRetryAfterSeconds(headers),
      reason: 'rate-limited',
      diagnostic: `GitHub PR Artifacts returned HTTP 429 (rate-limited)${tags}`,
    };
  }
  if (status >= 500 && status <= 599) {
    return {
      ok: false,
      status,
      name,
      degradable: true,
      stopBatch: false,
      reason: 'server-error',
      diagnostic: `GitHub PR Artifacts returned HTTP ${status} (server-error)${tags}`,
    };
  }
  if (status === 409) {
    return {
      ok: false,
      status,
      name,
      degradable: false,
      stopBatch: false,
      reason: 'conflict',
      diagnostic: `GitHub PR Artifacts returned HTTP 409 (conflict)${tags}`,
    };
  }
  if (status === 422) {
    if (isStructuredTypeConflict(info, combined)) {
      return {
        ok: false,
        status,
        name,
        degradable: false,
        stopBatch: false,
        reason: 'type-conflict',
        diagnostic: `Artifact "${name}" conflicted with an immutable type (HTTP 422, type-conflict)${tags}`,
      };
    }
    if (isStructuredSizeLimit(info, combined)) {
      return {
        ok: false,
        status,
        name,
        degradable: true,
        stopBatch: false,
        reason: 'size-limit',
        diagnostic: `Artifact "${name}" exceeded GitHub PR Artifacts size limits (HTTP 422, size-limit)${tags}`,
      };
    }
    return {
      ok: false,
      status,
      name,
      degradable: false,
      stopBatch: false,
      reason: 'validation-failed',
      diagnostic: `GitHub PR Artifacts rejected "${name}" (HTTP 422, validation-failed)${tags}`,
    };
  }
  if (status === 401) {
    return {
      ok: false,
      status,
      name,
      degradable: false,
      stopBatch: false,
      reason: 'unauthorized',
      diagnostic: `GitHub PR Artifacts returned HTTP 401 (unauthorized)${tags}`,
    };
  }
  return {
    ok: false,
    status,
    name,
    degradable: false,
    stopBatch: false,
    reason: 'http-error',
    diagnostic: `GitHub PR Artifacts returned HTTP ${status} (http-error)${tags}`,
  };
}

/**
 * Publish an `embedded_html` artifact to a GitHub Pull Request via REST API.
 *
 * Never throws on validation, HTTP, malformed response, or network failures.
 * Returns a structured outcome indicating whether the caller should silently
 * degrade (`degradable: true`), stop publishing remaining items in the batch
 * (`stopBatch: true` on HTTP 403/404/429), or surface an actionable error
 * (`degradable: false`). Guarantees `token` never appears in any returned field
 * or diagnostic.
 *
 * Canonical fallback URLs use the PR-scoped `number` field (never the global
 * database `id` field) when `html_url` is omitted.
 *
 * @param {{
 *   owner: string,
 *   repo: string,
 *   pullNumber: number,
 *   name: string,
 *   html: string,
 *   commitOid: string,
 *   token: string,
 *   apiBaseUrl?: string,
 *   webBaseUrl?: string,
 *   fetchImpl?: typeof globalThis.fetch,
 *   timeoutMs?: number,
 * }} params
 * @returns {Promise<
 *   | { ok: true, status: number, name: string, id: number | null, number: number | null, htmlUrl: string }
 *   | { ok: false, status: number | null, name: string, degradable: boolean, stopBatch: boolean, reason: string, diagnostic: string, retryAfterSeconds?: number | null }
 * >}
 */
export async function publishPrArtifact({
  owner,
  repo,
  pullNumber,
  name,
  html,
  commitOid,
  token,
  apiBaseUrl = DEFAULT_API_BASE_URL,
  webBaseUrl = DEFAULT_WEB_BASE_URL,
  fetchImpl = globalThis.fetch,
  timeoutMs = 20_000,
} = {}) {
  const safeName = typeof name === 'string' ? name : '';
  const rawTokenHint = typeof token === 'string' ? token.trim() : '';

  try {
    const cleanToken = sanitizeTokenCandidate(token);
    const failLocal = (reason, diagnostic) => ({
      ok: false,
      status: null,
      name: safeName,
      degradable: false,
      stopBatch: false,
      reason,
      diagnostic: redactToken(diagnostic, cleanToken || rawTokenHint),
    });

    if (!isSafeRepoSegment(owner)) {
      return failLocal('invalid-owner', 'Invalid repository owner.');
    }
    if (!isSafeRepoSegment(repo)) {
      return failLocal('invalid-repo', 'Invalid repository name.');
    }
    if (!isPositiveSafeInteger(pullNumber)) {
      return failLocal('invalid-pull-number', 'Pull request number must be a positive safe integer.');
    }
    const nameCheck = validateArtifactName(name);
    if (!nameCheck.ok) {
      return failLocal('invalid-name', nameCheck.reason);
    }
    if (typeof html !== 'string' || html.length === 0) {
      return failLocal('invalid-html', 'Artifact HTML body must be a non-empty string.');
    }
    if (typeof commitOid !== 'string' || !COMMIT_OID_RE.test(commitOid)) {
      return failLocal('invalid-commit-oid', 'commitOid must be a 40-character hexadecimal Git SHA.');
    }
    if (!cleanToken) {
      return failLocal('missing-token', 'A valid GitHub token is required to publish a PR artifact.');
    }

    const parsedWebBase = parseBaseUrl(webBaseUrl, { allowLoopbackHttp: true });
    if (!parsedWebBase) {
      return failLocal('invalid-web-base-url', 'Invalid webBaseUrl. Expected an HTTPS origin URL.');
    }
    const parsedApiBase = parseBaseUrl(apiBaseUrl, { allowLoopbackHttp: true });
    if (!parsedApiBase) {
      return failLocal('invalid-api-base-url', 'Invalid apiBaseUrl. Expected an HTTPS API origin URL.');
    }
    if (typeof fetchImpl !== 'function') {
      return failLocal('missing-fetch', 'A fetch implementation is required to publish a PR artifact.');
    }
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      return failLocal('invalid-timeout', 'timeoutMs must be a positive finite number.');
    }

    const apiOrigin = parsedApiBase.href.replace(/\/+$/, '');
    const webOrigin = parsedWebBase.origin;
    const encodedOwner = safeEncodeURIComponent(owner);
    const encodedRepo = safeEncodeURIComponent(repo);
    const encodedName = safeEncodeURIComponent(nameCheck.name);
    if (!encodedOwner || !encodedRepo || !encodedName) {
      return failLocal('invalid-name', 'Artifact URL parameters contain invalid Unicode sequences.');
    }
    const endpoint = `${apiOrigin}/repos/${encodedOwner}/${encodedRepo}/pulls/${pullNumber}/artifacts/${encodedName}`;

    let response;
    try {
      response = await fetchImpl(endpoint, {
        method: 'PUT',
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${cleanToken}`,
          'X-GitHub-Api-Version': API_VERSION,
          'Content-Type': 'application/json',
          'User-Agent': USER_AGENT,
        },
        body: JSON.stringify({
          type: 'embedded_html',
          body: html,
          commit_oid: commitOid.toLowerCase(),
        }),
      });
    } catch (error) {
      const name = safeErrorName(error);
      const isTimeout = name === 'TimeoutError' || name === 'AbortError';
      const code = safeTransportCode(error);
      const label = isTimeout ? 'Request timeout' : 'Network error';
      return {
        ok: false,
        status: null,
        name: nameCheck.name,
        degradable: true,
        stopBatch: false,
        reason: isTimeout ? 'timeout' : 'network-error',
        diagnostic: code
          ? `GitHub PR Artifacts: ${label} (${code})`
          : `GitHub PR Artifacts: ${label}`,
      };
    }

    if (!response.ok) {
      const rawText = await readBoundedText(response);
      return classifyHttpFailure(
        response.status,
        extractApiInfo(rawText),
        nameCheck.name,
        response.headers,
      );
    }

    let data;
    try {
      data = await response.json();
    } catch {
      return {
        ok: false,
        status: response.status,
        name: nameCheck.name,
        degradable: true,
        stopBatch: false,
        reason: 'invalid-response',
        diagnostic: `GitHub PR Artifacts returned invalid JSON for "${nameCheck.name}" (HTTP ${response.status}).`,
      };
    }

    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return {
        ok: false,
        status: response.status,
        name: nameCheck.name,
        degradable: true,
        stopBatch: false,
        reason: 'invalid-response',
        diagnostic: `GitHub PR Artifacts returned an unexpected response payload for "${nameCheck.name}" (HTTP ${response.status}).`,
      };
    }

    const hasNumberField = Object.hasOwn(data, 'number') && data.number !== undefined;
    if (hasNumberField && !isPositiveSafeInteger(data.number)) {
      return {
        ok: false,
        status: response.status,
        name: nameCheck.name,
        degradable: true,
        stopBatch: false,
        reason: 'invalid-html-url',
        diagnostic: `GitHub PR Artifacts returned an invalid artifact number for "${nameCheck.name}".`,
      };
    }

    const id = isPositiveSafeInteger(data.id) ? data.id : null;
    const number = hasNumberField ? data.number : null;
    const rawHtmlUrl = typeof data.html_url === 'string' && data.html_url ? data.html_url : '';
    const candidateUrl =
      rawHtmlUrl ||
      (number !== null
        ? `${webOrigin}/${encodedOwner}/${encodedRepo}/pull/${pullNumber}/artifacts/${number}`
        : '');
    const htmlUrl = validateArtifactHtmlUrl(candidateUrl, {
      owner,
      repo,
      pullNumber,
      webBaseUrl: webOrigin,
    });

    if (!htmlUrl) {
      return {
        ok: false,
        status: response.status,
        name: nameCheck.name,
        degradable: true,
        stopBatch: false,
        reason: 'invalid-html-url',
        diagnostic: redactToken(
          `GitHub PR Artifacts returned an unexpected html_url for "${nameCheck.name}".`,
          cleanToken,
        ),
      };
    }

    if (number !== null) {
      const urlSegment = new URL(htmlUrl).pathname.split('/').pop();
      const urlNumber = parseCanonicalPositiveIntegerSegment(urlSegment);
      if (urlNumber !== number) {
        return {
          ok: false,
          status: response.status,
          name: nameCheck.name,
          degradable: true,
          stopBatch: false,
          reason: 'invalid-html-url',
          diagnostic: `GitHub PR Artifacts html_url sequence did not match response number for "${nameCheck.name}".`,
        };
      }
    }

    return {
      ok: true,
      status: response.status,
      name: nameCheck.name,
      id,
      number,
      htmlUrl,
    };
  } catch (error) {
    const code = safeTransportCode(error);
    return {
      ok: false,
      status: null,
      name: safeName,
      degradable: true,
      stopBatch: false,
      reason: 'unexpected-error',
      diagnostic: code
        ? `GitHub PR Artifacts: Unexpected error (${code})`
        : 'GitHub PR Artifacts: Unexpected error',
    };
  }
}
