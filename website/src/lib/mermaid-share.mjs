// Framework-independent URL fragment sharing for Archify's Mermaid editor.
// Zero dependencies: runs identically in Node.js (tests), React (main), and vanilla JS (dev).
// Fragments (#v1:...) stay client-side and are omitted from HTTP requests,
// but they are NOT encrypted — anyone with the link can decode the diagram source.

export const ARCHIFY_EDITOR_URL = 'https://archify.si/mermaid-editor';
export const SHARE_HASH_PREFIX = '#v1:';
export const SHARE_SCHEMA_VERSION = 1;
export const MAX_SHARE_SOURCE_CHARS = 32_000;
export const MAX_SHARE_FRAGMENT_CHARS = 12_000;
export const MAX_SHARE_DECODED_BYTES = 128_000;
export const MAX_SHARE_TITLE_CHARS = 120;
export const MAX_SHARE_PRESET_CHARS = 40;

const ALLOWED_THEMES = new Set(['dark', 'light']);

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder('utf-8', { fatal: true });

/**
 * @typedef {{ v: 1; source: string; preset?: string; theme?: 'dark' | 'light'; title?: string; titleOverride?: boolean }} ShareState
 * @typedef {{ ok: true; state: ShareState } | { ok: false; code: string; error: string }} DecodeShareResult
 * @typedef {{ ok: true; fragment: string; encoding: 'z' | 'u'; length: number } | { ok: false; code: string; error: string; length?: number; limit?: number }} EncodeShareResult
 */

/**
 * @param {string} [title]
 * @param {string} [fallback]
 * @returns {string}
 */
export function slugifyTitle(title, fallback = 'mermaid-diagram') {
  const raw = String(title ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/g, '');
  return raw || fallback;
}

function bytesToBase64Url(bytes) {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(input) {
  if (typeof input !== 'string' || !input.length || !/^[A-Za-z0-9_-]+$/.test(input)) {
    return null;
  }
  if (input.length % 4 === 1) return null;
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((input.length + 3) % 4);
  let binary;
  try {
    binary = atob(padded);
  } catch {
    return null;
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function sanitizeShareState(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, code: 'INVALID_PAYLOAD', error: 'Shared link payload must be an object.' };
  }
  if (input.v !== SHARE_SCHEMA_VERSION) {
    return {
      ok: false,
      code: 'UNSUPPORTED_VERSION',
      error: `Unsupported shared link version "${String(input.v)}".`,
    };
  }
  if (typeof input.source !== 'string' || !input.source.trim()) {
    return { ok: false, code: 'INVALID_SOURCE', error: 'Shared link is missing Mermaid diagram source.' };
  }
  if (input.source.length > MAX_SHARE_SOURCE_CHARS) {
    return {
      ok: false,
      code: 'SOURCE_TOO_LARGE',
      error: `Shared diagram source exceeds the ${MAX_SHARE_SOURCE_CHARS.toLocaleString()} character limit.`,
    };
  }

  const state = { v: SHARE_SCHEMA_VERSION, source: input.source };
  if (typeof input.preset === 'string') {
    const trimmed = input.preset.trim();
    if (trimmed && trimmed.length <= MAX_SHARE_PRESET_CHARS && /^[A-Za-z0-9_-]+$/.test(trimmed)) {
      state.preset = trimmed;
    }
  }
  if (typeof input.theme === 'string' && ALLOWED_THEMES.has(input.theme)) {
    state.theme = input.theme;
  }
  if (typeof input.title === 'string') {
    const trimmed = input.title.replace(/\s+/g, ' ').trim().slice(0, MAX_SHARE_TITLE_CHARS);
    if (trimmed) state.title = trimmed;
  }
  if (typeof input.titleOverride === 'boolean') {
    state.titleOverride = input.titleOverride;
  }
  return { ok: true, state };
}

function normalizeOutgoingPayload(raw) {
  const source = typeof raw?.source === 'string' ? raw.source : '';
  if (!source.trim()) {
    return { ok: false, code: 'EMPTY_SOURCE', error: 'Cannot share an empty diagram.' };
  }
  if (source.length > MAX_SHARE_SOURCE_CHARS) {
    return {
      ok: false,
      code: 'TOO_LARGE',
      error: `Diagram source (${source.length.toLocaleString()} chars) exceeds the ${MAX_SHARE_SOURCE_CHARS.toLocaleString()} character share limit. Download SVG or copy JSON instead.`,
    };
  }
  const payload = { v: SHARE_SCHEMA_VERSION, source };
  if (typeof raw?.preset === 'string' && raw.preset.trim() && /^[A-Za-z0-9_-]+$/.test(raw.preset.trim())) {
    payload.preset = raw.preset.trim().slice(0, MAX_SHARE_PRESET_CHARS);
  }
  if (typeof raw?.theme === 'string' && ALLOWED_THEMES.has(raw.theme)) {
    payload.theme = raw.theme;
  }
  if (typeof raw?.title === 'string') {
    const title = raw.title.replace(/\s+/g, ' ').trim().slice(0, MAX_SHARE_TITLE_CHARS);
    if (title) payload.title = title;
  }
  if (typeof raw?.titleOverride === 'boolean') {
    payload.titleOverride = raw.titleOverride;
  }
  return { ok: true, payload };
}

async function deflateRaw(bytes) {
  if (typeof CompressionStream !== 'function') return null;
  const cs = new CompressionStream('deflate-raw');
  const writer = cs.writable.getWriter();
  const reader = cs.readable.getReader();

  // Read concurrently with writing so Chromium's zero-HWM CompressionStream never deadlocks.
  const writePromise = (async () => {
    try {
      await writer.write(bytes);
      await writer.close();
    } catch (err) {
      await reader.cancel(err).catch(() => {});
      throw err;
    }
  })();

  const readPromise = (async () => {
    const chunks = [];
    let total = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.byteLength;
    }
    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return out;
  })();

  const [, out] = await Promise.all([writePromise, readPromise]);
  return out;
}

async function inflateRawBounded(bytes, maxBytes) {
  if (typeof DecompressionStream !== 'function') {
    return { ok: false, code: 'DEFLATE_UNSUPPORTED', error: 'This browser cannot decompress compressed share links.' };
  }
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  const writePromise = writer.write(bytes).then(() => writer.close()).catch(() => {});
  const reader = ds.readable.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return {
          ok: false,
          code: 'DECOMPRESSED_TOO_LARGE',
          error: 'Shared link expands beyond the maximum allowed diagram size.',
        };
      }
      chunks.push(value);
    }
  } catch {
    await writePromise;
    return { ok: false, code: 'CORRUPT_STREAM', error: 'Shared link data is corrupted or truncated.' };
  }
  await writePromise;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, bytes: out };
}

function finalizeFragment(encoded, encoding) {
  const fragment = `${SHARE_HASH_PREFIX}${encoding}.${encoded}`;
  if (fragment.length > MAX_SHARE_FRAGMENT_CHARS) {
    return {
      ok: false,
      code: 'TOO_LARGE',
      error: `Encoded share link (${fragment.length.toLocaleString()} chars) exceeds the ${MAX_SHARE_FRAGMENT_CHARS.toLocaleString()} character URL limit. Download SVG or copy JSON instead.`,
      length: fragment.length,
      limit: MAX_SHARE_FRAGMENT_CHARS,
    };
  }
  return { ok: true, fragment, encoding, length: fragment.length };
}

/**
 * @param {ShareState} rawState
 * @returns {EncodeShareResult}
 */
export function encodeShareFragmentSync(rawState) {
  const normalized = normalizeOutgoingPayload(rawState);
  if (!normalized.ok) return normalized;
  const bytes = utf8Encoder.encode(JSON.stringify(normalized.payload));
  return finalizeFragment(bytesToBase64Url(bytes), 'u');
}

/**
 * @param {ShareState} rawState
 * @returns {Promise<EncodeShareResult>}
 */
export async function encodeShareFragment(rawState) {
  const normalized = normalizeOutgoingPayload(rawState);
  if (!normalized.ok) return normalized;
  const jsonBytes = utf8Encoder.encode(JSON.stringify(normalized.payload));
  const rawEncoded = bytesToBase64Url(jsonBytes);
  let bestEncoded = rawEncoded;
  let bestMode = 'u';

  try {
    const compressed = await deflateRaw(jsonBytes);
    if (compressed && compressed.byteLength > 0) {
      const zipEncoded = bytesToBase64Url(compressed);
      if (zipEncoded.length < rawEncoded.length) {
        bestEncoded = zipEncoded;
        bestMode = 'z';
      }
    }
  } catch {
    // Fallback cleanly to uncompressed base64url.
  }

  return finalizeFragment(bestEncoded, bestMode);
}

/**
 * @param {string} hashOrFragment
 * @returns {Promise<DecodeShareResult>}
 */
export async function decodeShareFragment(hashOrFragment) {
  if (typeof hashOrFragment !== 'string') {
    return { ok: false, code: 'INVALID_HASH', error: 'Invalid share link fragment.' };
  }
  const trimmed = hashOrFragment.trim();
  const body = trimmed.startsWith(SHARE_HASH_PREFIX)
    ? trimmed.slice(SHARE_HASH_PREFIX.length)
    : trimmed.startsWith('v1:')
      ? trimmed.slice(3)
      : null;

  if (body === null || !body.length) {
    return { ok: false, code: 'MISSING_PREFIX', error: 'URL fragment is not an Archify v1 share link.' };
  }
  if (trimmed.length > MAX_SHARE_FRAGMENT_CHARS) {
    return {
      ok: false,
      code: 'FRAGMENT_TOO_LARGE',
      error: `Shared link exceeds the ${MAX_SHARE_FRAGMENT_CHARS.toLocaleString()} character limit.`,
    };
  }

  let mode = 'u';
  let payloadB64 = body;
  if (body.startsWith('z.') || body.startsWith('u.')) {
    mode = body[0];
    payloadB64 = body.slice(2);
  } else if (body.includes('.')) {
    return { ok: false, code: 'UNSUPPORTED_ENCODING', error: 'Unsupported shared link encoding.' };
  }

  const rawBytes = base64UrlToBytes(payloadB64);
  if (!rawBytes) {
    return { ok: false, code: 'INVALID_BASE64', error: 'Shared link payload is not valid base64url.' };
  }

  let jsonBytes = rawBytes;
  if (mode === 'z') {
    const inflated = await inflateRawBounded(rawBytes, MAX_SHARE_DECODED_BYTES);
    if (!inflated.ok) return inflated;
    jsonBytes = inflated.bytes;
  } else if (rawBytes.byteLength > MAX_SHARE_DECODED_BYTES) {
    return { ok: false, code: 'PAYLOAD_TOO_LARGE', error: 'Shared link payload exceeds maximum allowed size.' };
  }

  let text;
  try {
    text = utf8Decoder.decode(jsonBytes);
  } catch {
    return { ok: false, code: 'INVALID_UTF8', error: 'Shared link payload contains invalid UTF-8.' };
  }

  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, code: 'INVALID_JSON', error: 'Shared link payload is not valid JSON.' };
  }

  return sanitizeShareState(parsed);
}

export function buildShareUrl(baseUrl = ARCHIFY_EDITOR_URL, fragment = '') {
  const cleanBase = String(baseUrl || ARCHIFY_EDITOR_URL).split('#')[0].split('?')[0];
  const normalizedFrag = String(fragment || '').startsWith('#') ? fragment : `${SHARE_HASH_PREFIX}${fragment}`;
  return `${cleanBase}${normalizedFrag}`;
}

function escapeMarkdownAlt(text) {
  return String(text ?? '')
    .replace(/\r?\n/g, ' ')
    .replace(/([\\\[\]])/g, '\\$1')
    .trim() || 'Archify Diagram';
}

/**
 * @param {{ title?: string; shareUrl?: string; svgPath?: string }} [options]
 * @returns {string}
 */
export function buildReadmeMarkdown({ title = 'Archify Diagram', shareUrl, svgPath } = {}) {
  const safeTitle = escapeMarkdownAlt(title);
  const slug = slugifyTitle(title);
  const imagePath = String(svgPath || `docs/archify-${slug}.svg`).trim() || `docs/archify-${slug}.svg`;
  const url = String(shareUrl || ARCHIFY_EDITOR_URL).trim();
  return `[![${safeTitle}](${imagePath})](${url})\n\n[Edit this diagram in Archify](${url})`;
}
