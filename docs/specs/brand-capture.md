# Brand capture invariants

See [Brand marks](../../archify/references/brand-marks.md) for when to capture,
how to pin the result and how to recover from a digest mismatch.

**Trust boundary.** The authored brand URL is the initial untrusted input.
After the first response, redirect locations (`Location` headers), the
`finalUrl` of the page fetch, and any favicon `href` values found in the
fetched page's HTML head also become request targets and are themselves
untrusted. The HTTP client treats every URL in this chain as untrusted and
enforces:
- **Byte caps**: `MAX_IMAGE_BYTES = 1024 * 1024` (1 MB) for icons;
  `MAX_HTML_BYTES = 256 * 1024` (256 KB) for favicon head reads.
- **Timeout** (default 8 s; `ARCHIFY_BRAND_CAPTURE_TIMEOUT_MS` overrides in
  the range `[100, 30000]`).
- **Content-encoding forced to `identity`** (no compressed body to decode).
- **DNS-pinned lookup** — the socket opens against the *exact* resolved
  address that passed validation, closing the TOCTOU window between
  hostname check and socket open.
- **Content-type allowlist** for icon responses
  (`image/png`, `image/jpeg`, `image/webp`, `image/x-icon`,
  `image/vnd.microsoft.icon`). The favicon signature is then matched
  against the declared type before any bytes are hashed or stored, so a
  hostile page cannot swap a script payload into a permitted MIME slot.
- **Length- and encoding-bounded parsing** before any artifact is hashed
  or stored.

A fetched page can choose the next favicon URL through its HTML head. The
same URL validation, response-type checks, and byte limits apply to that
request before its bytes are hashed and embedded.

## Icon discovery

Known-brand URLs resolve to the bundled vector instead of using the network.
For discovered icon `href` attributes, capture decodes the basic named references
`amp`, `quot`, `apos`, `lt`, `gt` (and their defined uppercase aliases), plus
decimal and hexadecimal numeric references, once before URL resolution. Thus
`/icon.png?v=1&amp;size=32` requests `/icon.png?v=1&size=32`. URL percent escapes
remain intact; nested escapes are not decoded recursively. This bounded decoder
does not add a general HTML parser or support every named HTML entity.
HTML reads stop at an explicit head ending outside comments, raw-text elements
and quoted attributes, including when those tokens span network chunks. The
256 KiB head limit and capture deadline still apply; a larger body after the
head is not read for icon discovery.
Icon candidates come from complete `link` tags outside comments, raw text and
template contents. Attribute values and lookalike names such as `data-href`
cannot supply icon declarations; quoted `>` characters stay within their tags.
For `text/html`, discovery treats `noscript` contents as raw text, matching
scripting-enabled HTML parsing; capture does not execute scripts. This exclusion
does not apply to `application/xhtml+xml`, where `noscript` links remain
discoverable. XHTML empty elements such as `<script />` and `<template />` do not
hide following links; the same trailing slash does not close those elements in
`text/html`.

## Response and container validation

For ICO captures, every directory entry must reference a non-empty image range
after the complete directory and within the downloaded file. This bounds check
also applies when reproducing a pinned capture. PNG/DIB payloads, multiple
images, shared or out-of-order ranges, and trailing bytes remain supported;
the check does not decode pixels or guarantee that an otherwise bounded payload
is decodable. A rejected ICO candidate does not prevent trying later icons.

Page, icon and redirect requests send `Accept-Encoding: identity`. Capture does
not decompress response bodies: a successful response declaring another content
coding is closed and rejected explicitly. This keeps the existing byte limits
and pinned digest tied to the unencoded representation. A later usable icon may
still succeed; otherwise an encoding error is retained instead of being hidden
by an unrelated favicon 404.

WebP capture checks the declared RIFF range, chunk headers, payload bounds and
required padding space. Still images need nonempty VP8/VP8L data; each ANMF
frame needs bounded subchunks and nonempty image data after its frame header.
Unknown chunks and bytes beyond the RIFF range remain accepted, and the digest
covers the complete original file. These are container checks, not full codec,
pixel, feature-flag or chunk-order validation.
