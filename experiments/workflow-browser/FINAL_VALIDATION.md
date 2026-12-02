# Final Workflow browser compatibility validation

2026-12-03 JST. Product source: `bcd81cc37f52d7db599fd609f74f0bb11173f73d`,
`archify` tree `f42d18be8a8e46a83bb5f8c8014dcde4772992c6`.
Bundle/demo source: `da5fcff321e6daebef0d1fe04a44eefb0833e9db`, with the same product tree.
Later evidence-only revisions may reuse these results under their original identities.
Agent-run checks are separate from the contributor's pending human review.

## Compatibility fixes and boundaries

| Audit ID | Reproduced pre-fix behavior | Final behavior / focused protection |
| --- | --- | --- |
| WF-01 | A non-string locale with valid translations throws before schema validation. | Initialize the document context at most once per public call, after successful validation; return the original typed schema diagnostics. Four JSON types, null/omitted and recovery are covered. |
| CLI-01 | Ordinary Dataflow/Architecture failure reporting adopts unconditional records and duplicates one failure. | Node `rendererFailure` retains JSON-only accumulated-record selection. Preserve distinct diagnostics, order, evidence/fixes and existing output channels. No renderer-specific deduplication. |
| SHARED-001 | An externally registered Node catalog no longer reaches direct Workflow compilation. | Prefer that registered immutable catalog when present; retain document contexts otherwise. Browser contexts remain independent. |
| SHARED-002 | ENV-only quality disappears from direct Node SVG metadata. | Inject call-time ENV fallback only into SVG root attributes; keep layout/validation/retry quality unchanged. Fourteen configurations match the base's complete results. |
| WF-02 | Unexpected validator exceptions escape instead of returning the legacy failure. | Restore the original catch around the same two validation calls; unrelated context/render exceptions still propagate. |

Each regression has a test-before-fix commit and a minimal fix commit. The Node
contracts were measured on `506ec6d1`, violated by the pre-fix code and restored
after the fixes; browser assertions also check the corresponding typed results.
Upstream test expectations were not weakened. The new browser-policy test's
validator-getter expectation was updated to the measured upstream failure result;
the post-validation exception assertion remains. Another new test now uses a valid
fixture to reach context initialization after validation.

The factory retains the existing browser default (`false`) and lets a host select
`true` or `false`. Node retains its existing import-time JSON environment policy.
This affects diagnostics consumed by retry and repair logic, not just formatting.
Authored brands remain rejected; Git evidence remains an unverified notice;
caller `sourceEvidence` is neither read nor passed through the browser entry.

## Scoped comparison and test accounting

See [machine-readable compatibility results](compatibility-validation.json).
Captures include rejected inputs and are not counts of successful compilations.

| Scope | Final result |
| --- | --- |
| 21 input/profile cases × five modes | 105/105 complete results match their old same-policy references; 42/42 Node/browser same-policy pairs match. |
| Existing browser entry | 21/21 results retain the legacy default; 21/21 also match explicit factory(false). Factory-default behavior is covered by the eight option tests and four-function Chrome check. |
| 13 control inputs × five modes | 65/65 full results, observed traces and coverage match; 26/26 same-policy control pairs match. |
| CLI render/validate/deliver | Nine fixed conditions retain exit 1/no HTML; four human outputs match byte-for-byte, five machine diagnostic arrays match. Delivery UUID/time differences are retained. |
| Existing six suites | 336 passed, 0 failed, 0 skipped. |
| Browser-policy tests | Eight passed, 0 failed, 0 skipped. |
| New regression files | 29 passed, 0 failed, 0 skipped. These overlap broader runs; do not add them as unique totals. |
| Additional direct API boundaries | 75 captures; 30/30 same-policy Node/browser comparisons and 15/15 browser-default comparisons match. |
| Registered locale / standalone i18n | Five registered-state results and 52 standalone conditions match the base. A fresh unregistered locale separately preserves the spike's document translation behavior. |
| Quality metadata | 14/14 complete results match the base, including ENV changes after import and an input that would fail if ENV leaked into layout gates. |
| Other-diagram failures | Eight final API/CLI captures match base stdout/stderr/exit and parsed payloads without normalization. |

Of 30 additional Node API results, 28 match the base completely. The other two
retain the spike's existing warning for a valid unknown locale, matching the
pre-fix PR and option D. This is distinct from losing typed schema diagnostics.
The registered-catalog restoration does not remove document translations or
locale warnings from genuinely unregistered contexts.

Real rank/lane inputs supplement the original control matrix. Twenty bounded
discovery inputs produced rank feedback in seven cases and lane feedback in ten
(overlapping categories). Two selected inputs were replayed in 26 captures:
10 same-policy Node/browser and 12 base/revision pairs match complete results,
observed traces, request/feedback control and selected layout receipts. Rank
feedback reaches success; the lane input retains its authored-pin conflict.
Successful lane recovery remains unverified. These inputs produce no positive
verified repair; the original 65-capture matrix covers actual verified repairs.

Suppression/isolation was additionally traced through real crossing/placement
repair callers: eight base/fixed captures preserve full results and outer state.
No regression was reproduced, so suppression/isolation implementation was not changed.
The same-message/different-subject string-index limitation remains pre-existing;
explicit detail queues preserve both subjects. Its redesign is outside this spike.

## Complete local regression runs

P/F/S are Node's passed/failed/skipped totals; parent outcomes and overlapping
profiles are not additive unique-test counts. The base full runs are reused from
their recorded `506ec6d1` execution with matching source/tools. Windows fixture
prerequisites are additionally replayed on base and final.

| Scope | Base P/F/S | Final P/F/S |
| --- | ---: | ---: |
| Root, all 322 final inventory files | 4052 / 15 / 235 | 4103 / 15 / 235 |
| Code Analysis full, 80 files | 948 / 17 / 8 | 948 / 17 / 8 |
| Browser full, 65 files | 425 / 1 / 0 | 425 / 1 / 0 |
| Core compatibility, each Node 18/20/22/24 | 19 / 0 / 0 | 19 / 0 / 0 |

Root: all 15 failed identities and diagnostic fingerprints match the base, with
51 added identities (14 earlier spike tests + eight policy tests + 29 new tests).
Code Analysis: all 17 failures match the base. Browser: the same export-filename
test fails, but the loop aborts on a different input (base English, final Spanish);
the dark export assertion still sees the preceding light filename. Actual names
are retained, not normalized into equality. All eight relevant test/Viewer/export
source blobs are unchanged. No new failed identity was found in these runs.

The [full regression receipt](regression-validation.json) records 22 fresh run
receipts and 15 compared phases, including the following additional scopes:

| Scope | Base P/F/S | Final P/F/S |
| --- | ---: | ---: |
| Windows contracts part 1 | 214 / 1 / 20 | 214 / 1 / 20 |
| Windows contracts part 2 | 184 / 1 / 9 | 184 / 1 / 9 |
| Windows portability | 116 / 1 / 7 | 116 / 1 / 7 |
| Hermes | 7 / 0 / 0 | 7 / 0 / 0 |
| DSH static | 41 / 2 / 0 | 41 / 2 / 0 |

The three Windows profiles preserve complete failure details. Controlled Node
22/24 gates fail prerequisite preparation on both base and final: this host
cannot provide the required case-sensitive/UNC/8.3 fixtures, so their test bodies
did not execute. Required flags were not relaxed. DSH's tarball mismatch retains
the same error/actual/expected values, differing only in the generated temporary
directory. Existing failures are not replaced with successes.

The dependency-junction layout initially made the strict vendor check
produce foreign-path comments/wrapper keys. An isolated, self-contained copy of
the same 23 dependency packages passed the original vendor script with unchanged
source and committed vendor bytes. No product vendor output was regenerated;
the initial setup failures remain in local receipts.

The [historical matrix](VALIDATION.md) retains the original 119 execution records
and all before/after tables; those are not relabeled as new-head runs.

## Actual browsers and presentation

[Chrome results](chrome-validation.json) record Chrome 158.0.8127.90:
176 records = 172 compiler API calls + four host JSON parse failures; 724 recorded
checks, zero failures. Four actual functions share one offline page. The check
covers v1/v2, detailed/ordinary diagnostics, invalid locale types, A→B→A translation
contexts, recovery, brand/Git boundaries and unread throwing `sourceEvidence`
getters. 148 complete results match recorded Node expectations, including 80
fresh-reference comparisons. All 22 runtime-module hashes, bundle and HTML
hashes were rechecked. Local HTTP requests remained 2→2 after offline switching.
This is functional Chrome evidence, not WebView2 or a performance measurement.

The [native receipt](native-validation.json) records a real Windows WebView2
158.0.4370.45 run of production Vite assets in an isolated Rust debug application.
It uses the final Archify product tree, MaCaEditor build source `e8d7d60f` and
driver `f737c304`. Configured CSP and Tauri capability files are unchanged from
MaCaEditor `a8e8317d`; configured and observed response policies have different
hashes, so byte-identical effective CSP is not claimed. The host policy already
allows inline styles and Wasm evaluation. The standalone CSP is separate.

Offline valid/syntax/schema/semantic/layout failure and recovery, document
switching, hostile input, brands, Git notices, all three UI diagnostic policies,
four invalid locale types and unread `sourceEvidence` getters passed. No external
requests, page errors or CSP violations were observed. Source inspection confirms
the compiler path has no IPC and the preview uses the existing sanitizer and an
inert image sink; this is not a dynamic count of all application IPC.

| Native nodes / edges / lanes | Compile median (min–max), ms | Edit-to-preview median (min–max), ms | Largest frame gap, ms |
| --- | ---: | ---: | ---: |
| 3 / 2 / 1 | 3.3 (2.9–3.6) | 166.8 (159.6–171.4) | 16.8 |
| 20 / 16 / 4 | 22.5 (21.4–27.6) | 185.9 (181.7–192.0) | 16.8 |
| 100 / 83 / 17 | 115.3 (105.3–125.2) | 303.5 (289.8–317.9) | 116.7 |

Each size has five synthetic lane-chain edits, with a 150 ms debounce included
only in edit-to-preview. Compile excludes JSON parsing; largest frame gap is the
maximum main-thread `requestAnimationFrame` interval. The first measured 3-node
native compile was 22.7 ms, distinct from these warm edits and total startup.
**100 nodes still block the UI thread.** The [previous native receipt](https://github.com/mikoto2000/archify/blob/bed1ae1f2a4f06469cecd84ef414660e63126ca2/experiments/workflow-browser/native-validation.json)
records warm compile medians of
4.0/23.9/127.2 ms and preview medians 162.2/190.5/317.3 ms. This small probe found
no material warm slowdown, but the previous policy was false and the final UI
uses true; it is not a general optimization benchmark. Heavy regression jobs
finished before timing; ordinary host background activity was not controlled.

[Standalone measurements](standalone-validation.json) separately record Chrome
158.0.8127.90: warm compile medians 3.5/22.8/123.1 ms, preview medians
159.9/180.8/286.9 ms, again five edits/size including debounce. A separate fresh
process measured first compile 63.4 ms and first display 107.2 ms; neither is
warm edit-to-preview or total startup. No standalone frame-gap value was captured.
The standalone functional/offline/recovery check also passed with no observed
external requests, page errors or CSP violations.

The [valid preview](native-preview.png) and [typed diagnostic](native-diagnostic.png)
are new captures of the same native binary after the main run. A 1200×760 capture
clip excludes the local-path footer; original full screenshots remain local.
These images do not supply independent performance measurements.

The image display adapter adds the XML namespace and minimal light CSS to raw
SVG; native MaCaEditor also applies its existing sanitizer. Neither embeds SVG
in the parent DOM or ports the CLI Viewer/font/theme bake pipeline. Raw compiler
SVG/diagnostic/receipt equality and image-display checks are separate evidence.
Complete CLI-themed visual equivalence remains unverified.

## Bundle measurement

[Build conditions, hashes and per-file counts](bundle-measurement.json) identify
`da5fcff3`, Node 22.23.2/zlib 1.3.1-e00f703, Vite 6.4.1/esbuild 0.25.12.
Each scope is one production-minified ES JavaScript chunk; HTML/CSS and other
assets are excluded. gzip uses level 9, windowBits 15, memLevel 8 and the default
strategy per emitted file. Targets are es2020/edge88/firefox78/chrome87/safari14;
no source maps or module-preload shim. Archify-only retains both API exports.

| Scope | Uncompressed bytes | gzip bytes | Change from measured f8 source, raw / gzip |
| --- | ---: | ---: | ---: |
| Standalone demo, including UI/preview | 1,493,898 | 216,510 | +791 / +297 |
| Archify entry and transitive dependencies, no UI/preview | 1,491,358 | 215,402 | +798 / +274 |

The increase is below 0.15% for gzip in either scope. This is a size observation,
not a performance claim. The MaCaEditor application bundle is not Archify-only size.

## Source extraction and distribution

[Source comparison](source-comparison.json) uses raw Git blobs from `506ec6d1`
and `bcd81cc3`: 9,680/9,826 core lines match exactly and in order (98.514146%),
including whitespace/line endings. Both whitespace auxiliary comparisons remain
9,680. Exact matched bytes total 417,015; all 27 old/core/retained blobs have LF,
final newline and no BOM. Known NUL source normalization has equivalent runtime keys.
Of 406 original functions, 369 are source-identical: 322 in cores, 47 retained.
All 80 residual intervals were reviewed, with zero unexplained interval or bulk
formatting change. Compared with the earlier 9,669/9,804 result, necessary fixes
add 22 target lines and restore 11 matching lines. This does not prove behavior
or unchanged state lifetime.

The canonical ZIP contains 461 tracked files, SHA256
`23369b04a9a031f1175da4bfdfdb15083356f97920ca7c7484a705487ab77b10`.
An isolated Windows extraction with no ancestor `node_modules` and empty
`NODE_PATH` passed the existing package smoke, including CLI/Explainer/Story and
Code Analysis. Fourteen development dependencies were unresolved; both browser
exports and schema failures executed from the archive. This is not a live Skill
installation or a signed-release test.

## Reproduction and limits

Use the pinned pnpm and official Node 22 runtime described in CONTRIBUTING.

```sh
pnpm run test:focus test/workflow-i18n-compatibility.test.mjs test/workflow-svg-quality-compatibility.test.mjs test/legacy-renderer-diagnostics.test.mjs test/workflow-browser-diagnostic-options.test.mjs
pnpm run test:full
pnpm run test:browser
pnpm run test:generated
```

The [demo README](README.md) gives build/test steps and the browser boundary.
Synthetic probes establish the recorded fixed-input behavior, not Agent authoring
quality or every possible workflow. Long-duration memory stress, other OS/WebViews,
dense-graph responsiveness, stable SDK/npm publishing, Worker execution and full
Viewer support remain separate work. Raw logs and experiment worktrees remain
local; only the scoped summaries needed to assess this implementation are included.
