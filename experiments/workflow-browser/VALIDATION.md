# Workflow browser validation records

The [final compatibility validation](FINAL_VALIDATION.md) records the subsequent
regression fixes, caller-selected browser diagnostics and final-source checks.
The historical comparison below is retained under its original revision and
date; its results are not relabeled as executions of the final implementation.

## Historical local before/after validation — 2026-12-02

Compared **`506ec6d1e903bccf455660c903944f4275e369c1` → `bed1ae1f2a4f06469cecd84ef414660e63126ca2`** on **2026-12-02**: Windows 10.0.26300 x64, Node **22.23.2**, Chrome **158.0.8127.90**. Clean pinned worktrees ran sequentially with identical tools/environment and separate update/compile caches where enabled. The comparison changed no source/tests. This record covers the pinned runtime revisions; its full matrix was not rerun for the subsequent documentation-only update.

**119/119 execution receipts collected: 58 phase pairs (116 executions) plus 3 candidate-only gates.** The 58 pairs comprise 29 Node test phases, 27 passing command gates and 2 blocked Windows prerequisite gates. These are execution records, not 119 tests or 119 successful runs. **No new failing test identity and no phase-level pass→fail transition were observed.** The 14 added root tests all passed: 6 diagnostic-isolation tests and 8 browser-compiler tests. Existing failures and setup limits remain below.

## Paired Node results

Values are Node's **passed / failed / skipped** counts; cancelled = **0 throughout**. Counts include parent outcomes and overlapping profiles; do not sum as unique tests. Individual failure comparison excludes `subtestsFailed` aggregates.

| Phase | Before P/F/S | After P/F/S |
| --- | ---: | ---: |
| Root full | 4052 / 15 / 235 | 4066 / 15 / 235 |
| Code Analysis full | 948 / 17 / 8 | 948 / 17 / 8 |
| TypeScript SDK 5.6.3 **and** 6.0.3, **each** | 84 / 0 / 0 | 84 / 0 / 0 |
| Browser full | 425 / 1 / 0 | 425 / 1 / 0 |
| Extra browser cases | 4 / 0 / 0 | 4 / 0 / 0 |
| Site language integration | 7 / 0 / 0 | 7 / 0 / 0 |
| Website Node | 94 / 1 / 7 | 94 / 1 / 7 |
| Website browser: Pages | 8 / 0 / 0 | 8 / 0 / 0 |
| Website browser: Cloudflare | 8 / 0 / 0 | 8 / 0 / 0 |
| Cloudflare deployment contract | 4 / 0 / 0 | 4 / 0 / 0 |
| Website native-tar replay | 2 / 0 / 0 | 2 / 0 / 0 |
| Contributor cards | 17 / 0 / 0 | 17 / 0 / 0 |
| Hermes integration | 7 / 0 / 0 | 7 / 0 / 0 |
| DSH static | 41 / 2 / 0 | 41 / 2 / 0 |
| DSH native-tar replay | 1 / 0 / 0 | 1 / 0 / 0 |
| Core compatibility: Node 18.20.8, 20.20.2, 22.23.2, 24.22.1, **each** | 19 / 0 / 0 | 19 / 0 / 0 |
| Windows contracts 1 | 214 / 1 / 20 | 214 / 1 / 20 |
| Windows contracts 2 | 184 / 1 / 9 | 184 / 1 / 9 |
| Windows portability | 116 / 1 / 7 | 116 / 1 / 7 |
| Windows Node 24 core smoke | 19 / 0 / 0 | 19 / 0 / 0 |
| Windows Node 24 command-shell | 3 / 0 / 1 | 3 / 0 / 1 |
| Noncanonical Node 24 archive rejection | 1 / 0 / 0 | 1 / 0 / 0 |
| Same-volume hardlink check | 1 / 0 / 0 | 1 / 0 / 0 |
| Pinned MCO reproduction | 1 / 0 / 0 | 1 / 0 / 0 |
| Export filename isolated replay | 0 / 1 / 0 | 0 / 1 / 0 |

These 25 rows cover **29 paired Node phases** (2 SDKs, 4 compatibility runtimes). All 58 Node captures completed without errors or identity collisions. Node 18/20 omit summary events; terminal TAP counts/plans were verified against receipts and JSONL outcomes.

## Command gates

All **27 paired command gates** below exited **0 before and after**; these are separate from Node test counts.

| Group | Gates covered | Before / after |
| --- | --- | --- |
| Generated artifacts (5) | viewer, brand marks, validators, release identity, goldens | All passed |
| Analysis prerequisites (2) | Python and vendored-source checks | Both passed |
| Website (4) | check, Pages build, Cloudflare build/output check | All passed |
| Media (1) | WebM full smoke | Passed |
| Package (6) | ZIP build/freshness, extraction/smoke, isolated extraction/smoke | All passed |
| Java probes (7) | bindings; Maven and enhanced extraction, comparison, freshness | All passed |
| DSH distribution (1) | Real distribution acceptance, 45/45 stages per revision | Passed |
| DSH discovery supplement (1) | Native readonly Skills CLI discovery, original stdout assertions | Passed |

Candidate-only **locale consistency, demo build, and demo test** gates also all exited **0**. Package validation additionally reran the full smoke outside repository/dependency ancestors: no ancestor/global resolution candidates, empty `NODE_PATH`, and 14 development packages confirmed unresolved. Both isolated smokes passed; the initial functional run is retained separately.

## Retained failures and limits

- Analysis's 17 failures and root's 15 have matching diagnostics on both revisions: jscpd inventory/CLI quoting, Windows separators/8.3 assertions, fake `gh`, and Git null-device handling. Native C/C++/Go/Java coverage ran without missing-tool skips.
- The same Export filename test failed in both full runs **and** isolated replays. The failing loop input differed: full run `checkout-diagram` → `checkout-platform`; replay `checkout-platform` → Spanish `pagos`. Each dark-export assertion also found the preceding light SVG. Actual filenames remain distinct; the test, Viewer template, fixture and renderer blobs match across pins.
- Website's initial GNU-tar failure differed only in process PID. DSH's tarball failure differed only in an escaped temporary-directory suffix; its readonly-discovery failure matched. Native tar supplements passed **2 website tests / 1 DSH test per revision**, and native Skills discovery passed on both. Original failures were retained under their original labels, never replaced with replay successes.
- The **2 controlled-Windows prerequisite gates** each exited **1 on both revisions**: required case-sensitive/UNC/extended-UNC/8.3 fixture roots were unavailable under the nonadministrative host. Controlled E2E bodies were **not executed**. Each contracts/portability failure also explicitly required the missing 8.3 roots; required flags stayed enabled.
- Supplementary runs covered the original root skips as **185 passed + 1 executed/failed + 49 remaining**, and all 7 website skips passed elsewhere. Analysis retains 8 POSIX/Linux-only skips. Thus **57 original gap identities remain: 53 platform-specific + 4 filesystem-specific**, equally on both pins. Linux/macOS CI coverage is outside this Windows comparison.

This versioned summary preserves the complete comparison tables and failure analysis for upstream readers. Raw logs, inventories, receipts and per-test diffs remain retained locally and are not included in this repository. Matching used file/scope/name/occurrence; path/location/timing noise was normalized, assertion values preserved. Existing failures and blocked coverage remain visible; this is not an all-green CI claim.

The recorded native MaCaEditor probe has separate provenance and limitations in [native-validation.json](native-validation.json); this local test matrix does not replace that probe. See the [demo README](README.md) for setup, browser API and CSP guidance.
