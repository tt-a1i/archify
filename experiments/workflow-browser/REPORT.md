# Workflow browser implementation and validation

Status: **PARTIAL** pending actual MaCaEditor/WebView2 integration and clean
final-head hosted CI. Browser execution is demonstrated; this is not a claim
of a supported, stable SDK.

## Scope and baseline

- Upstream scope: [maintainer approval](https://github.com/tt-a1i/archify/issues/1450#issuecomment-7281570101)
  for a Workflow-only data-only spike sharing one compiler with the CLI.
- Design reference: v0.2, investigated at `3dccf81688933b5a019b2487c806ccf2c54e840b`.
- Implementation base: upstream `dev` at `506ec6d1e903bccf455660c903944f4275e369c1`.
  Its 69 changed paths relative to the design reference concern the development
  version and generated documentation/Viewer artifacts; renderer source is
  unchanged. The working branch is `codex/workflow-browser-support`.
- Initial characterization: 56 tests passed before extraction. Nine complete
  compiler-result hashes cover three maintained v1/v2 inputs under omitted,
  standard and showcase quality. The raw SVG, receipt and diagnostics remain
  byte-identical on those cases. These are a bounded extraction control, not a
  general layout golden policy or real Agent generation benchmark.

## Responsibilities and dependency boundary

The old entry paths remain available. The compiler algorithm moved to
`workflow-compiler-core.mjs`; its existing functions remain at module scope.
A small factory supplies document i18n through explicit internal options,
including repair and layout-feedback calls. Public Node arguments remain
`{ workflow, qualityProfile, sourceEvidence }`.

| Module | Shared responsibility | Existing Node entry retains |
| --- | --- | --- |
| `diagram-core.mjs` / `cli.mjs` | Cross-collection contracts, SVG/link/focus helpers | Input preparation, filesystem, Git, environment defaults, Viewer output and notices |
| `utils-core.mjs` / `utils.mjs` | Escaping, text measurement, definitions, sigils | Viewer template localization and substitution |
| `diagnostics-core.mjs` / `diagnostics.mjs` | Normalization, recording, dedupe, message lookup, suppression/isolation | stderr, process handlers, JSON mode, exit behavior, Buffer/Atomics writes |
| `i18n-core.mjs`, `i18n-browser.mjs`, `i18n.mjs` | One translation resolver; independent document contexts | Manifest/catalog file loading and legacy registration API |
| `brand-marks-core.mjs` / `brand-marks.mjs` | One Symbol/WeakMap, resolved mark lookup, dimensions and SVG | DNS, HTTP, URL/digest validation and resolution |
| `legend-core.mjs`, `change-marks-core.mjs` | One drawing implementation with document i18n | Thin wrappers using legacy Node locale registration |
| `geometry-core.mjs` / `geometry.mjs` | Existing geometry/quality rules | Environment-variable fallback at legacy gates |

Actual AST-traversed before/after edges are recorded in
[`evidence/dependencies.json`](evidence/dependencies.json). Before extraction,
27 reachable modules pull in nine distinct Node built-ins: fs, path, url,
crypto, child_process, dns/promises, http, https and net. The browser entry
reaches 22 modules, with no nonrelative dependency, Node import, runtime file or
network API, process boundary, Node polyfill, or bundler externalization stub.
Static and literal dynamic imports are walked; nonliteral dynamic imports fail
the regression gate. Runtime code generation is also rejected.

The existing generated validators remain unchanged and import only
`portable-path.mjs`. An additional dependency missed by the design was
`Buffer.byteLength` there; it now uses standard `TextEncoder`, retaining the
existing path tests. Geometry's environment fallback also needed extraction.
No Ajv runtime generation, polyfill, fetch-based dictionary loading or
Vite-specific core code was added. Acorn is a development-only graph-test tool.

Every public compiler call isolates the list, dedupe set, message index and
suppression depth, restoring them in `finally`. Accepted diagnostics come from
the compiler's final receipt, not abandoned candidate recordings. Each internal
compile attempt also owns a child scope, so a discarded candidate cannot enrich
a later attempt's errors through the message index. Locale
warnings are appended once without emitting a second CLI warning. Unexpected
schema implementation errors propagate instead of being relabeled as user
input failures. No drawing algorithm or `supportedFixes` policy was changed.
The Node adapters retain the old JSON-mode message-index enrichment policy;
recording remains independent of output format. The default data-only compiler
and browser use the legacy direct-call diagnostic shape. This preserves the
existing v1 `layout/constraint` result as well as CLI JSON's enriched codes.
The context restores this policy along with its other state after exceptions.

Other adjustments to the design are limited to compatible internal file names,
the additional geometry/path boundaries, and generated plain JavaScript locale
data rather than JSON import attributes (so the old Node compatibility range
can import the same module). The canonical manifest/JSON files remain the only
translation source.

## Phases and checks

- Phase 0: upstream agreement and source drift inspected; import graph traced;
  Node output characterized. Existing Engineering Profile checks are still
  limited to Architecture `deployment-ownership`. Workflow Git fields remain
  `meta.repository` and node `sources`; no schema expansion was needed.
- Phase 1: environment boundaries extracted; compatibility entrypoints retained.
  The existing brand/i18n/diagnostic suites pass 72 tests with normal Windows
  permissions. The restricted initial run failed local HTTP and atomic-output
  filesystem checks; those results are not product regressions or successes.
- Phase 2: browser entry, generated catalogs, graph/host-API gate, equality,
  repeated/frozen-input, translation/failure isolation, unsupported-feature and
  quality-precedence checks added. The final focused results are recorded below.
  New browser tests first failed because the browser entry did not exist, then
  passed after implementing it.
- Phase 3: offline Chromium integration passed on Windows, including valid →
  JSON syntax error → semantic error → fixed valid input. Errors clear and image
  display recovers. No external requests, page errors, CSP violations or hostile
  title/label execution occurred. Actual MaCaEditor/Tauri WebView2 is untested.

The restrictive production page uses an SVG image rather than parent-DOM
insertion. Raw compiler SVG lacked an XML namespace for standalone image
decoding, as well as presentation CSS supplied by the Viewer. The example's
minimal output adapter supplies both. It does not port Viewer HTML generation,
fonts, full themes or standalone-export behavior. The preview was visually
inspected for visible nodes, labels and arrows; it is not perceptual acceptance
of every diagram/theme or proof of the real editor's CSP.

Vite 6.4.1 production build succeeds from the local Archify package. The main
JavaScript is approximately 1.49 MB (219 KB gzip); Vite reports its usual large
chunk warning. All existing generated validators and seven enrolled catalogs
are included. Reducing that footprint is a separate possible follow-up, not an
excuse to fork validation or dictionaries in this spike.

## Performance and evidence

Windows `10.0.26300` x64, Chrome `158.0.8127.90`, headless 1440×1000,
offline after initial local asset load; five edits per fixture, 150 ms debounce.
The generated fixtures contain 3/2/1, 20/16/4, and 100/83/17 nodes/edges/lanes.
Timing measures compilation separately from parsing, and image-load latency
both with and without debounce. These are synthetic lane chains, not a bound
for arbitrary dense workflows. Other repository tests ran on the same machine.

| Nodes / edges / lanes | Compile (ms) | Start to image load (ms) | Edit to image load, including debounce (ms) |
| --- | --- | --- | --- |
| 3 / 2 / 1 | 3.4–4.0 | 6.4–7.5 | 157.0–164.1 |
| 20 / 16 / 4 | 21.5–26.4 | 26.6–33.7 | 177.0–185.2 |
| 100 / 83 / 17 | 112.5–136.3 | 124.2–147.6 | 277.5–298.1 |

Machine-readable samples and valid/error/recovered screenshots are retained in
`evidence/`. The 100-node synchronous compile can occupy the main thread for
hundreds of milliseconds. Worker integration is recommended for larger editor
documents; debounce alone does not eliminate an individual blocking call.
No Worker or layout-performance refactor is included.

## Validation limits and follow-up

`pnpm run test:full` passed the existing generated checks and goldens, then
stopped in Code Analysis (909 passed, 30 failed, 34 skipped). One failure was
the intentionally relocated validator→diagnostics import expected by its
self-bootstrap test; that expectation is updated to the shared core and is
rechecked separately. The other failures include unavailable/unusable native
Go tooling, a Python executable mismatch, and Windows CLI quoting. Those
unrelated tools and product paths are not repaired here. Root Node coverage
is run separately because the compound command did not reach it.

The separate existing browser selection passed **15 tests**, covering i18n in
all five legacy modes, offline fonts, and Workflow edge-label contrast. This
does not claim a full browser/WebM/platform matrix. Hosted CI and human review
remain independent acceptance requirements.

Official Node 22.23.2 (zlib `1.3.1-e00f703`) passes **288 focused tests** across
the browser-compiler contracts, existing Workflow compiler and frozen-input
and hard contracts, geometry, portable paths and the public all-diagram CLI smoke. The
final `pnpm run test:generated` passes, including the new catalog freshness
check and all existing goldens. The updated Code Analysis self-bootstrap test
passes independently. The canonical archive is rebuilt with that official
toolchain; it does not publish or install anything.
Runtime source revision for the final focused run is `86adbfc7`.
A clean detached checkout of the tracked source independently produces the
same canonical ZIP. A first local build exposed CRLF working bytes in two
new core files despite LF Git blobs; those working bytes were normalized,
and only the archive/receipt needed correction. The corrected SHA-256 is
`44a11e0e602840f37be55f9652e02166aa1a95897dabf1254fa80d191b07299a`.

The edit-loop complete root run executed **4,310 tests: 4,042 passed, 26 failed,
242 skipped** (684.99 seconds). This was not a final-head green run. Two issues
introduced by this work were corrected: preserving legacy v1 diagnostic codes
without making recording depend on JSON mode, and renaming the ordinary Node
test so it does not enroll implicitly as a real-browser suite. The unchanged v1
assertion now passes. Diagnostic compatibility/process boundaries pass 131
focused tests. A follow-up selection passes 155 of 158 tests, with only the
three baseline-reproduced Windows path-normalization failures remaining.
Unchanged coverage from the broad run is retained under its original edit-loop
identity; the 288 final tests cover the changed runtime boundary. The broad
run's other failures include shell/unzip availability, native 8.3 behavior,
POSIX-only injected executables, Git null-device spelling, and runner path
assertions. Their logs are retained locally; not every failure was independently
replayed on the base, so no universal unrelated-failure claim is made.

The scoped test-value check reused existing CLI/brand/i18n tests and added the
uncovered host-dependency, per-document isolation and unsupported-feature
boundaries. The exact-output hashes protect this extraction rather than a new
layout policy. The focused simplify-codebase survey retained compatibility
wrappers because other diagram callers still import them; it found no
worthwhile further consolidation inside this authorized boundary. A dead
unclassified-error fallback and now-unused imports were removed.

The existing browser-gate path-normalization failures are reproducible on a
separate source archive of the unchanged base: three tests expect POSIX path
strings while receiving native Windows backslashes. Git Bash on PATH resolves
separate shell-availability failures. These observations do not relabel the
complete local run as green or establish the cause of every other failure.

Required follow-up: run the local package in MaCaEditor with its unchanged CSP
on Windows WebView2; record host version and an offline edit round-trip; verify
UI responsiveness on representative real documents; consider Worker execution;
review bundled distribution notices and bundle size before shipping. Other
OS/WebViews, full Viewer HTML, Git verification, every brand, stable SDK exports,
npm publication, releases and live installation are outside this spike.
