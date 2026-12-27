# Brand marks

Use a brand mark only when a real product, provider, model family, channel, or
service identity helps the reader. Semantic `type` still explains what the node
does; `brand` explains whose product it is.

## Agent decision path

1. Search the built-in catalogue when the request names a recognizable brand:

   ```bash
   node bin/archify.mjs brands "Claude" --json
   ```

2. Put the returned canonical ID in the node, participant, or state:

   ```json
   {
     "id": "planner",
     "type": "backend",
     "label": "Claude",
     "brand": "claude"
   }
   ```

3. If there is no catalogue match and the user supplied the official website,
   capture its icon explicitly:

   ```bash
   node bin/archify.mjs brands capture "https://partner.example.com" --json
   ```

   Put the command's digest-pinned `brand` value in the authored node:

   ```json
   {
     "id": "partner",
     "type": "external",
     "label": "Partner portal",
     "brand": {
       "url": "https://partner.example.com",
       "sha256": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
     }
   }
   ```

4. If there is no match and no user-provided URL, omit `brand`. Do not invent a
   URL or silently assign a visually similar company.

Known-brand URLs resolve to the bundled vector instead of using the network.

## Capture safety and recovery

Treat every URL as untrusted, including redirects, final URLs and icon links.
Never bypass capture checks. Capture reads up to 256 KiB of page head and
1 MiB per icon (PNG, JPEG, WebP or ICO). Only uncompressed responses are accepted.
The default deadline is 8 seconds (`ARCHIFY_BRAND_CAPTURE_TIMEOUT_MS` accepts
100–30000 ms). A later usable icon can succeed after a rejected candidate.

Unknown URL capture accepts only bounded raster image formats, blocks
credentials, nonstandard public ports, and private or link-local destinations,
uses bounded concurrency and one total deadline, and returns the captured
content digest. Later render and validate operations require that exact digest;
blocked, unavailable, changed, oversized, or unsafe content fails closed instead
of silently changing the artifact.

Remote-brand provenance in capture receipts, node metadata and SVG/HTML keeps
the source URL's HTTP(S) scheme, host, port and path, but omits userinfo, query
strings and fragments. The authored `brand.url` and all download/redirect URLs
remain unchanged so existing pins still reproduce the same bytes and digest.
Credential-bearing download URLs remain rejected. Built-in marks retain their
recorded catalogue provenance.

The public source link identifies the original site/path, not necessarily a
downloadable asset: removing a signed query or a query-based page selector can
make that link unusable or less specific. Prefer capturing a stable public
landing page that exposes the intended icon when one is available; do not edit
an existing pin's URL without capturing and verifying that source again. Paths
are retained, so this normalization is not a general URL-secret scrubber.

After upgrading from a version that captured inactive HTML markup (including
`noscript`), an existing URL pin may fail with `brand/digest-mismatch` because
discovery now selects a different icon. Inspect the intended icon, rerun the
capture command above for the same URL, and explicitly replace the authored
`brand` value with the returned pin. Existing pins are not rewritten
automatically, and digest verification remains enforced.

The final artifact never fetches a brand asset when opened. Preset vectors and
digest-verified captured site icons remain embedded in SVG, PNG, WebP, JPEG,
Share Card, and WebM exports.

Use `node bin/archify.mjs brands --json` to inspect all canonical IDs, aliases,
categories, domains, and provenance. Current categories cover AI, cloud,
engineering, data, collaboration, business systems, channels, languages, and
frameworks.
