# Delivery contract

## Failed finalize and candidate repair

`finalize` stops at the first non-passing gate. Start with compact stdout or
`evidence.summaryReceipt`. Open the full sidecar only for missing repair evidence.

- Fix `meta.quality_profile` and schema errors before geometry. Four checks
  cover basic validation. Showcase requires all nine checks, zero composition errors, and zero warnings.
- A dense full-schema ERD may use `standard` for its first complete-field pass.
  Require zero structural errors, no edge-through-node failures, complete field
  rows and a readable grouped grid. Record composition warnings.
- With `--candidate-sha256` the digest is verified and automatic editing is off.
  Keep frozen input intact even on failure. Apply authorized corrections only
  to a new copy without the previous digest.

### Citation repair

Only an editable candidate without `--candidate-sha256` can get one automatic
retry when all initial diagnostics are `repository-evidence/line-out-of-range`.
For canonical JSON (`JSON.stringify(parsed, null, 2)` plus LF), `finalize` may
narrow `end_line` to the last pinned line if the start exists. Other formats,
invalid starts, missing files and mixed failures need author repair.
Verify the cited fact yourself.

Inspect `autoRepair` for changed ranges and hashes. A pass keeps the repair.
On failure, `specification` and diagnostics describe the retry. Check
`autoRepair.outcome` for restoration. Preserve external edits and inspect a
`restore-failed` result before retrying. A thrown exception can leave an older
receipt. Only a completed passing command counts.

### Repair an editable candidate

1. For `input/read`, locate the readable file relative to the working directory.
   Keep its contents unchanged. `--repo-root` locates source evidence only.
2. For failed validation, edit the connected neighborhood named by the diagnostics.
   Preserve semantics, meaningful labels, evidence and agreed topology.
   Use `--layout-json` only if measurements are missing. For Workflow v2 use
   the stable compiler receipt.
3. For several routes sharing nodes, make one [placement repair](architecture-layout-repair.md).
   Reflow a blocked main path and keep clear unrelated geometry. Save the best
   route-checked layout before viewport repair. If new collisions appear,
   restore it and address the remaining canvas or text constraint.
4. Rerun the complete `finalize` at the same effective quality. Match
   `--quality standard` or `--quality showcase` to `meta.quality_profile`.
   Include `--repo-root <repo-root>` for repository work. Omit any previous
   `--candidate-sha256`. For existing browser evidence from another candidate,
   use a fresh `--out-dir <output-stem>.review-<revision>` for both `finalize` and `visual-check`.
5. Track each issue by code, subject, stage and evidence. A lower count alone
   does not establish progress. New issues start their own sequence. After
   two focused repairs, inspect measured geometry or the relevant contract.
   After one evidence-based retry, report the concrete gap.

Use standalone `validate` only for focused diagnosis, with `--repo-root` for
repository work. On `candidateFrozen: true` run `nextAction.arguments`,
replacing only `<output.html>`, without editing, revalidating or rereading.
Retry environment or evidence failures against those frozen bytes. A measured
reason to edit creates a new candidate requiring full `finalize` without the old hash.

## Batch delivery

Investigate the repository and write separate candidate JSON files in parallel.
Group jobs by the **physical directory of the output HTML**. Within each group,
serialize complete `finalize` and `deliver` calls. Wait for one command to exit
before starting the next, even for different filenames or symlinked paths.
For concurrent delivery, give each worker a distinct physical HTML directory
and separate review evidence directories (omit `--out-dir` or pass a distinct
path per worker). `finalize --out-dir` relocates review evidence and leaves the
HTML lock in place.

The directory lock rejects a competing writer with `delivery/concurrent-attempt`.
Let the owner finish, then retry the blocked command in order. Leave the lock,
journal and provenance intact. See [Validate and deliver](#validate-and-deliver)
for ownership checks and stale-lock recovery.

## Validate and deliver

`render` and direct renderer entry points print classified authoring failures
to stderr as readable diagnostics and exit 1. Input read/JSON parse failures
use `input/read` or `input/json-parse`; output filesystem failures use
`output/write` and identify the output path. Schema and layout failures keep
their existing rule codes. Use the advertised `validate --json` or
`deliver --json` interface for a machine receipt; `render` has no `--json` flag.
Unexpected implementation failures retain debugging information in human
mode and remain `internal/unclassified` in machine receipts.

Declared local Explainer chart data and native-diagram specification files are protected inputs,
including physical aliases. Delivery and finalize refuse sidecars that would overwrite those inputs,
including when resource preparation fails; an uninspectable draft cannot publish failure evidence.

### Verified delivery and finalization

Run `finalize` directly on a complete first candidate and after every repair.

```bash
node bin/archify.mjs finalize <type> <candidate.json> <output.html> --quality showcase --json
```

For standalone delivery of a frozen candidate use the same effective quality.

```bash
node bin/archify.mjs deliver <type> <candidate.json> <output.html> --quality showcase --json
```

`deliver` renders a private same-directory snapshot and only replaces the
target after all artifact checks pass. Verify the SHA-256 and byte counts for
`specification` and `artifact`. Before checking, delivery embeds the required
[update notice](update-awareness.md), recorded as `updateNotice`. Opening the
page and copying the localized prompt work offline.

`finalize` reuses embedded validation from one verified `deliver` per attempt.
Only [bounded citation repair](#failed-finalize-and-candidate-repair) can retry
the full sequence automatically. Frozen candidates never enter that retry.
After commit it runs strict `check --require-provenance`, then
`browser-check --require-provenance` for native diagrams or Explainers with
`--browser-check`. Each attempt stops at the first failed or skipped stage.
A later check failure does not undo delivery.

- Read compact stdout or `<output-stem>.finalize-summary.json` for gates, artifact
  identity, diagnostics and paths. `diagnosticSummary.omittedByCode` counts hidden entries.
- Use `<output-stem>.finalize.json` for stage receipts and timings when an audit is
  requested or the compact evidence cannot guide repair.
- `--out-dir` moves both receipts. `--receipt <path.json>` overrides the full path
  and derives `<path>-summary.json`. Neither moves the HTML.
- `visualReview: "not-requested"` means no captures or perceptual review.
  `visualReviewRecommendation` is advisory. Trace `affectedRoutes` in the default
  viewport (up to eight crossing pairs and eight detours). For truncated lists see
  `composition.routeReview` in the strict check. Check `directCorridorBlockers` for
  intervening nodes. For blocked paths follow [Architecture layout repair](architecture-layout-repair.md)
  before tuning labels or ports.

A passing `validate --json`, `deliver`, or `finalize` receipt may carry `diagnostics[]` entries with
`severity: "warning"` for Viewer locale fallbacks (`i18n/*`). They fail no gate. When the artifact
should be fully localized, repair the listed keys from their `evidence` and rerun `finalize`.

For a measured automatic Architecture with a large unused leading area, the
compact receipt may include `layoutReviewRecommendation`. Its
`composition.leadingSpace` evidence accounts for nodes, boundary titles,
routes and labels. Check whether that space is intentional; if not, reposition
the connected scene while preserving meaning and user-fixed geometry, then
finalize again. This suggestion changes no gate or exit status and requires
no screenshot. A fixed canvas or uncertain measurement receives no suggestion.

A passing native `finalize` covers all four gates. An Explainer without
`--browser-check` records `not-run` for that stage. Replay individual commands
only on explicit request, for focused diagnosis or recovery. Never treat a
preserved older artifact as current after failure.

Private Chrome starts only after strict checks pass. The full stage receipt
includes `execution: "in-process"` and the equivalent standalone `command`.

The HTML and sidecar commit can roll back while the writer owns the lock.
Check diagnostics for retained staging and backups. An interrupted commit
can leave a journal and checkers then fail closed. A failed attempt never invokes an opener
or authorizes capture. Even after commit, `delivery/lock-release` means failure. Resolve the lock before trusting the pair.

Run strict `check` after `deliver` exits zero. Run `browser-check` or optional
`visual-check` only after that strict check exits zero. A failed marker,
recovery journal, or delivery lock makes every checker fail before accepting
the preserved HTML; report the diagnostics and complete a successful recovery
delivery before collecting new browser evidence.

### Static path diagnostics

Static `check` supports `M/L/H/V/Q/Z` and their relative forms.
`A/C/S/T` trigger `artifact/svg-path-unsupported`. Invalid syntax triggers
`artifact/svg-path-malformed`. Both add `svg_path_data` and fail the check.
Locate the source using the one-based `pathIndex`, `role`, `id`, `command`,
`reason` and `tokenOffset` (zero-based UTF-16 offset in decoded `d`).

### Evidence boundaries

1. `deliver` proves deterministic artifact checks and byte identity.
2. `browser-check` collects required automated browser evidence from the exact artifact without capturing images.
3. `visual-check` optionally adds artifact-bound screenshots and a contact sheet.
4. Perceptual visual review records a human or image-capable reviewer's judgment.

Passing one claim never implies the others. Never claim that the deterministic receipt includes browser or perceptual review evidence.

### Delivery metadata

Each delivered output has two artifact-specific metadata paths. When an output
stem is too long for those derived filenames, Archify shortens it and appends a
stable hash:

- `<output-stem>.delivery.json` records the latest completed attempt.
- `<output-stem>.delivery-pending.json` is the recovery journal for an attempt
  in progress.

### Delivery locks

One directory-wide `.archify-delivery-lock.json` protects the physical output
directory, including aliases. Serialize even different filenames. Legacy
`<output-stem>.delivery-lock.json` entries also block delivery. Never clear
compatibility locks simply because a newer lock exists.

Use a local filesystem and cooperating writers on Node.js 18+. Avoid mixed
versions through aliases. Locking cannot protect against unrelated writers
or guarantee distributed access on NFS or SMB.

An existing directory or legacy lock is handled without automatic recovery:

| Observed lock state | Required `deliver` result |
| --- | --- |
| No directory entry | Attempt exclusive creation; only its success grants ownership. |
| Valid schema-v1 lock whose PID is running, or whose death cannot be established | Exit 1 with `delivery/concurrent-attempt`; preserve every shared path. |
| Valid schema-v1 lock whose PID is known to have exited | Exit 1 with `delivery/lock-stale`; preserve the lock, artifact, journal, and current provenance exactly. |
| Unreadable, malformed, symlink, dangling symlink, directory, or other non-regular lock entry | Exit 1 with `delivery/lock-invalid`; preserve the entry and every other shared path. |
| An acquired capability no longer matches the current lock or journal | Exit 1 with `delivery/ownership-lost`; stop all shared-path mutation. |
| The matching owner cannot remove its lock | Exit 1 with `delivery/lock-release`; preserve the lock. |

A `delivery/lock-stale` diagnostic identifies the absolute output and lock
paths plus the original PID and receipt ID. Recovery is deliberately explicit
and serial: stop all delivery attempts for that physical output directory,
confirm that no active delivery owns it and that the reported stale entry has
not been replaced, remove only the reported lock, then rerun `deliver`. Do not
remove an artifact, current provenance, or pending journal as part of
stale-lock recovery.

Fix filesystem errors before retrying. If unrelated data occupies the lock
path, use another physical output directory. A rejected contender writes
neither journal nor failed provenance.

### Interrupted publication

`render`, `deliver`, `compare` and `preview` recheck the output slot and refuse
changed, uncertain or non-regular targets. Multiple hard links to a write
target cause `output/target-hardlinked`. Hard links still count for read
identity and alias checks. A symlink to a single-link regular file is
preserved while its resolved target is updated.

Publication protects against clobbering and allows recovery. An interruption
can leave the public path absent. For a single artifact, look for
`.archify-remove-*/publication-recovery-v1.json` beside `previous`.
Stop concurrent writers. Use only the exact reported recovery directory.

```bash
node bin/recover-output.mjs /absolute/path/to/.archify-remove-<id> --json
```

The helper verifies the directory, record, backup and destination.
It preserves any existing claimant. Inspect uncertain records manually.
If recovery itself stops with both public and backup bytes present,
preserve both for operator resolution. A completed recovery is idempotent.
Recovery covers process interruption, without a power-loss guarantee.

For paired publication, follow the reported journal and private backup
paths instead. Preserve recovery evidence, resolve filesystem errors and
retry `deliver` serially. For `compare` see [comparison recovery](#recovering-a-failed-comparison).

### Provenance

A lock or pending journal blocks `check`, `browser-check` and `visual-check`
even if unreadable or a dangling link. A legacy raw pending journal also
blocks redelivery even alongside an encoded journal. Leave both intact.
For reserved stems, raw legacy provenance is read only if the encoded sidecar
is absent.

Strict checks require a `schemaVersion: 1` receipt with `status: "current"`,
`command: "deliver"`, a unique `receiptId`, diagram `type`, absolute `input`
and `output` paths, and specification and artifact SHA-256 and byte counts.
The artifact path and bytes must still match. A missing,
inconsistent or symlinked receipt cannot establish provenance. Use a
single-link regular file. Extra links fail with
`delivery/provenance-hardlink-unsupported`.

A preserved HTML file may have `status: "failed"` or an older receipt blocked
by a journal. On `delivery/ownership-lost` leave the successor's files alone.
For `provenance: "unrecorded"` restore metadata access. Complete a successful
`deliver` before trusting the output, even if no failure marker survived.

Artifacts with no sidecar, journal, or lock remain supported for backward
compatibility and for the lower-level `render` command. Their checker receipts
report `provenance: "unknown"`; use `--require-provenance` to turn that state
into a non-zero failure when the workflow requires a successfully delivered
artifact:

```bash
node bin/archify.mjs check <output.html> --require-provenance
node bin/archify.mjs browser-check <output.html> --json --require-provenance
```

## Output path contracts

Archify intentionally separates durable authored paths from command-line paths:

- Required authored `meta.output` is a portable POSIX-relative path such as
  `reports/diagram.html`. It uses `/`, ends in a non-empty `.html` basename,
  and cannot contain an absolute or drive-relative prefix, URI, backslash,
  empty or dot segment, control character, unpaired UTF-16 surrogate, Windows
  alternate-data-stream separator or invalid filename character, trailing dot
  or space, DOS device name, or a component over either the 255-byte UTF-8 or
  255-code-unit UTF-16 limit. It resolves from the current working directory
  and must remain physically inside that directory, with an `.html` target,
  after symbolic links are followed. Durable output and archive names reject
  Windows short-name shapes such as `PROGRA~1`. Descriptive
  repo/Git paths are exempt from this restriction.
- Explicit CLI output arguments use the active host's native syntax and can
  resolve outside the working directory. On Windows prefer ordinary absolute
  drive, UNC or relative paths. Avoid ambiguous roots, device paths and streams.
  Existing native aliases require verified physical identity. On POSIX use
  POSIX names. All hosts reject NUL, unpaired surrogates and overlong components.

These contracts are not interchangeable: an explicit CLI output does not hide
an invalid durable `meta.output` (including a missing value), and `validate`
checks the authored output even when it does not publish to that path. A
workflow v1-to-v2 migration may explicitly receive a portable durable
replacement through `migrate workflow old.json new.json --to-schema 2 --output
reports/diagram.html`; that value is written only to its separate verified v2
destination. This migration-candidate exception does not repair the source or
bypass any non-output schema or compiler error. For every other repair, add a
portable POSIX-relative `.html` path to `meta.output`; no schema-version change
is otherwise required.

CLI HTML output paths must end in
`.html`, including after symbolic-link resolution. Compare receipt paths must
end in `.json`. A type mismatch fails before writing with
`output/cli-extension` or `output/cli-resolved-extension`. These checks prevent
accidental file-type overwrites; they do not sandbox explicit CLI directories
or prevent replacement of an existing artifact of the expected type.

## Architecture Diagnosis offer

After a passing `finalize architecture` with `--repo-root`, the full receipt
and compact summary include `codeAnalysisOffer` if a bounded scan finds
sources eligible for the default analysis. The offer includes the effective
finalize `quality`, passes it in `start.argv`, and records a `dependencies`
status of `installed` or `missing`. Finalize performs these checks without
starting analysis or installing anything.

End the delivery summary with the capability section below, in the user's
language, once per repository in the task. It is part of the summary, not a
separate question, so users learn what Diagnosis does even if they never
reply. Skip it if the user already asked for or declined analysis in this
task. Keep the bullets; adapt only wording, not the claims. If `dependencies`
is `missing`, the installed Skill copy is incomplete: replace the closing line
with the reinstall line, because analysis cannot start. If the offer includes
`linkedDiagrams: true`, add that sibling-diagram links work from the original
delivered diagram, not from the Diagnosis server. Mention the diagram button
only when `codeAnalysisOffer.diagramButton` is `true`; otherwise drop that
sentence. Start only after the user agrees.

**中文**

**还可以：架构诊断**（Archify 自带，在本机运行）
- **环形星图**：几千个文件、几万个函数之间的依赖一眼看全
- **可旋转的 3D 模型**：换个角度看模块怎么连在一起
- **组件问题数**：直接标在这张架构图上，哪里最拥挤、哪里有循环依赖、哪些依赖图里没画
- 每条发现都能点开看源码，也能一键交给 AI 修

回复「好」我就启动。图右上角的「架构诊断」按钮也随时能看到这个功能。
（依赖缺失时，最后一句改为：分析组件缺失，需要先重新安装 Archify 才能使用。）

**English**

**Also available: Architecture Diagnosis** (built into Archify, runs locally)
- **Radial star map**: dependencies across thousands of files and functions at a glance
- **Rotatable 3D model**: see how modules connect from any angle
- **Issue counts per component**, right on this diagram: where things are most crowded, where dependencies cycle, and which dependencies the diagram doesn't show
- Every finding opens its source and can be handed to an AI as a fix task

Reply "yes" and I'll start it. The **Code Analysis** button at the top right of the diagram shows this anytime.
(If dependencies are missing, the closing line becomes: The analysis components are missing; reinstall Archify to use it.)

After consent, run `start.argv`. Add `--locale zh-CN`, `--locale zh-TW`, or
`--locale en` if needed. For a repository with several supported
languages, select the adapter with `--language` as described in the
[Code Analysis guide](../modules/code-analysis/docs/USAGE.md#agent-entry-and-investigation).
Share the printed local URL. The original architecture diagram appears first.
Click **Code Analysis** (**架构诊断** / **架構診斷** in Chinese) to run analysis and open the
component findings, radial star map, and Atlas 3D views.

## Comparison presentation changes

Architecture comparisons include authored `meta.translations` in presentation changes. Adding,
removing or editing translations changes `summary.presentationChanged`; reordering translation keys
does not. An empty translation object is equivalent to an omitted catalog for presentation
classification; the canonical source digest still records the authored representation. Component,
relationship, boundary and repository-provenance classifications remain independent.

## Recovering a failed comparison

`compare` commits an HTML artifact and its JSON receipt as a pair. If that commit
fails, it attempts to restore the previous files. A complete rollback removes
the temporary directory as usual.

If a previous file cannot be restored, compare exits non-zero with
`delta/commit-rollback-failed` and retains the recovery directory. In the JSON
failure receipt, `diagnostics[].evidence.recoveryDirectory` identifies that
directory and `recoveryFiles` lists `{ backup, target }` paths for the files whose
restoration failed. Human-readable diagnostics also print the recovery paths.

Resolve the filesystem error, inspect the current targets, and restore each
listed backup to its corresponding target before retrying. Keep the recovery
directory until both previous files have been recovered and verified; it can
also contain rejected candidate files, which must not be mistaken for backups.
Successful comparisons and failures before commit retain their normal cleanup.

## Automated browser evidence

`finalize` runs the required browser gate against the exact trusted HTML without
rerendering or modifying it. For focused diagnosis, the equivalent standalone
command is:

```bash
node bin/archify.mjs browser-check <output.html> --json --require-provenance
```

Use Chrome/Chromium or Microsoft Edge. Set `ARCHIFY_CHROME` to select a
specific executable. An invalid override disables fallback. Automatic
discovery tries Chrome/Chromium before Edge. The command
measures light-theme containment at 1440×900, 1600×1000, 1920×1080, and
2048×1320, and verifies the requested light theme at all four viewports, the dark
theme at both endpoints, and READ/Still runtime states. A requested theme that
resolves to a different theme fails with measured evidence. It creates one
`<output-stem>.browser-check.json` receipt and no screenshots or contact sheet.
Pass `--out-dir <dir>` to place the receipt in a separate evidence directory.
The receipt binds the artifact SHA-256 and byte count, identifies
`evidenceKind: "automated-browser"`, and reports
`visualReview: "not-requested"`.

In a macOS Codex Seatbelt session, Archify avoids automatically starting a
desktop browser bundle. macOS application registration can abort before the
DevTools handshake. Retry the browser operation with host approval, or use
`ARCHIFY_CHROME` for a runtime known to work in that environment. A blocked
launch leaves the browser gate failed until a real check succeeds.

Horizontal overflow always fails. Normal document-level vertical scrolling is
accepted only with a renderer-declared contract and measured readable text.
Automatic canvases declare `data-reader-fit="intrinsic-height"` (height fitting)
or `data-reader-fit="width-first"` (Sequence and Waterfall reading width); their adaptive
Reader must reach its readable width and expose `data-reader-overflow="authored"`.
Architecture with an explicit `meta.viewBox` instead declares
`data-diagram-type="architecture"` and `data-reader-fit="authored-height"`:
its SVG coordinates, aspect ratio and existing Reader width behavior stay
unchanged. Its full SVG must remain inside the diagram panel without internal
scrolling or clipping, and the document must permit vertical scrolling.
The receipt records `verticalScrollAccepted: true` and
`overflowDisposition: "readable-vertical-scroll"`. Missing or unknown declarations,
explicit viewBoxes in other modes, unreadable text, horizontal overflow,
clipping and Viewer chrome collisions remain failures. Do not add an internal
diagram scroller or hide overflow.

`browser_evidence` in the handoff records only the outcome of this automated
command:

- `passed` maps from exit 0 and receipt `status: "pass"` after every required measurement completes and passes.
- `failed` maps from exit 1 and receipt `status: "fail"` when the inspection finds a defect, the command fails, or a runtime error leaves the evidence incomplete.
- `skipped` maps only from exit 2 and receipt `status: "skipped"` when no supported browser is available and the inspection does not run.

Runtime failures leave incomplete evidence and must not be normalized to
`skipped`. They do not invalidate an already successful deterministic delivery.
Retry an environmental failure in a browser-capable execution context when
practical. Keep the packaged transport unchanged unless the failure reproduces
through that seam in a capable environment.

On Windows, a relaunch can break the DevTools pipe before the first response.
Retry from a normal non-elevated PowerShell outside any elevated or
compatibility-mode parent. Do not disable the sandbox or suppress de-elevation.
A zero-response failure alone does not establish the cause.

A provenance failure exits before browser inspection and persists a failed
browser-check receipt bound to the attempted artifact. If the failure receipt
cannot be written, the diagnostic names that incomplete evidence.

Both browser commands inspect the exact delivered HTML without modifying or rerendering it.

## Sequence width review

`layoutReviewRecommendation.action: "inspect-sequence-width"` is advisory.
Its `evidence` measures unused space to the right of fixed participant
columns after message labels, notes and segment titles. It adds no warning,
failure, screenshot requirement, automatic edit or perceptual approval.

`meta.column_fit` defaults to `"spread"` even with `meta.viewBox`. An authored
viewBox stays fixed and insufficient capacity fails. Use `meta.column_fit: "fixed"`
to retain historical fixed coordinates, including for older omitted-fit inputs.

1. Check whether the fixed geometry is intentional. Preserve intentional
   geometry and disclose the suggestion if changes are unauthorized.
2. Only when a change is authorized, save the candidate and set just
   `meta.column_fit` to `"spread"`. Keep participant order, messages and their
   y positions, labels, notes, sources and canvas dimensions. Rerun the complete
   `finalize` once with `--out-dir <folder>/width-review`.
3. On failure restore the candidate and finalize with `--out-dir <folder>/width-restore`.
   Report the remaining suggestion and stop.

## Optional capture evidence

`visual-check` remains backward compatible for a requested or escalated
perceptual review:

```bash
node bin/archify.mjs visual-check <output.html> --summary --require-provenance
```

`--summary` returns compact JSON with all diagnostics and absolute paths to the complete receipt,
contact sheet, and every screenshot. For a chosen visual review, inspect the relevant captures;
capture success is not perceptual approval. `--json` retains the full receipt output for existing
consumers. Both modes run the same checks and keep the same exit status. If cleanup fails after
publication, the summary retains the final failure diagnostics and `publication` recovery details;
the linked receipt records the earlier committed evidence.

It performs the same automated browser measurements, captures light/dark
screenshots at 1440×900 and 2048×1320, and writes four viewport PNG sidecars,
one relative-path HTML contact sheet, and one JSON receipt. `--out-dir <dir>` moves all of these sidecars together.
Open the HTML contact sheet in a browser or inspect the viewport PNGs with an image reader. Its receipt reports `visualReview: "pending"` because captures do not themselves
make a perceptual judgment. Capture and provenance failures follow the ownership rules below.

The receipt, contact sheet and four PNGs form one owned evidence set.
Changed paths, new claimants, hard links and uncertain identities fail closed
with `viewer/evidence-path-conflict`. Preserve existing files and any reported
recovery locations. Retry in a fresh `--out-dir` for changed artifacts.

An existing visual evidence set is replaceable only when a regular
`visual-check` receipt proves ownership of the same artifact and evidence
directory, and its exact sidecar manifest matches every existing contact-sheet
or PNG byte count and SHA-256 digest. A missing, malformed, unknown, mismatched,
or incomplete ownership record never authorizes deletion. Failed and skipped
runs retire prior screenshots/contact sheets only as part of the same verified
transaction when that ownership proof succeeds; otherwise they preserve all
unknown evidence and report `viewer/evidence-path-conflict`.

Even if Chrome is unavailable or provenance fails, never delete unowned
evidence. Only a verified set can be retired with a failed or skipped receipt.
These outcomes leave deterministic delivery and perceptual review independent.
Retry environmental failures in a browser-capable context.

`browser-check` applies the same private-snapshot, identity, ownership, and no-clobber rules to its
single JSON receipt. Its namespace is separate from `visual-check`, so a browser-only rerun cannot
remove capture evidence.

## A new candidate at an existing output path

Browser evidence belongs to exact artifact bytes. After editing a candidate whose previous HTML
already has browser evidence, choose a fresh evidence directory before running the next `finalize`;
this preserves the old receipts and captures without an avoidable ownership-conflict retry.
`--out-dir` relocates the new browser-check receipt and, by default, the finalize receipt and
summary. An explicit `--receipt` overrides the finalize receipt path; its summary follows that path.
Successful delivery still rewrites the requested HTML and its sibling `*.delivery.json`. Earlier
browser or visual evidence remains bound to its original artifact bytes and must not be treated as
evidence for changed HTML:

```bash
node bin/archify.mjs finalize architecture candidate.json diagram.html --quality showcase --repo-root <root> --out-dir diagram.review-2 --json
node bin/archify.mjs visual-check diagram.html --out-dir diagram.review-2 --summary --require-provenance
```

The evidence directory is not an archive of the HTML. Copying the HTML there alone does not rebind
receipt paths or provenance. If a historical snapshot is needed, preserve the candidate and artifact
separately before overwriting them; do not assume copied receipts validate a relocated artifact.

Keep the requested HTML path stable. Use a new revision directory for each changed candidate, and
retain the same directory for retries of unchanged bytes. For a diagram without repository evidence,
omit `--repo-root`. Let the commands create their output directory. A prior validation failure that
produced no HTML or browser evidence needs no new directory. Never remove unknown evidence to make a
retry pass.

## Optional opening

Add `--open` only when the user wants an immediate local preview. It runs after
the verified pair commit has completed, its recovery journal has been removed,
and the delivery lock has been released successfully. It uses one argument-array
OS opener with a five-second bound on macOS and Linux, and a fifteen-second bound
for PowerShell startup on Windows. The receipt records `open.status`; failed or
unavailable launch attempts also include normalized `open.failure` details.
Keep it off for CI, unattended agents, and non-interactive environments.
Failure or unsupported opening does not invalidate delivery; its
status proves only whether the local opener invocation succeeded.

## Last-Good Live Preview

For an active desktop authoring loop only:

```bash
node bin/archify.mjs preview <type> <input>.json <output>.html --quality showcase
```

Preview watches one explicit input on loopback, binds each stable digest to a private snapshot, and
advances only after the existing verified delivery pipeline passes. Invalid, half-written, deleted,
or superseded input leaves the previous verified revision on screen and on disk. Identical bytes do
not rebuild or reload.

The preview runtime ships inside the zero-dependency Skill ZIP and must work without `node_modules`.

Never start it by default. Do not use it for CI, unattended agents, remote sharing, or mobile use.
`--no-open` is only for a user who will open the printed local URL or for loop testing.
Stop it with Ctrl-C before handoff. The first Ctrl-C drains the active delivery without publishing it;
a second Ctrl-C forces shutdown of both delivery processes and HTTP connections, including incomplete requests.
Shutdown preserves the last verified artifact and removes only staging files whose ownership can be verified.
If delivery is interrupted before its receipt reaches Preview,
unconfirmed files and recovery material may remain in the private staging directory;
shutdown does not recursively delete unknown contents.
Server state, port, source path, diagnostics, error text, and reload tokens must never enter the generated artifact or any export.

## Perceptual review

The automated path ends with the deterministic browser gate and reports
`visual_review: not_requested`. Ordinary generation does not require screenshots
or an image-reading step, including newly authored or repositioned Architecture.
When the requested output is for a README or project document, open it at the
intended reading size and follow the path that answers the reader's question.

For a project README, deliver a static SVG by default unless the user specifically asks for a link
or interactive HTML. For other project documents, deliver an SVG when a static image is requested.
Run `node <skill-dir>/bin/export-svg.mjs <diagram.html> <image.svg> [auto|light|dark]`. This uses
the standalone Viewer’s SVG export and requires Chrome or Chromium (`ARCHIFY_CHROME` can select its
executable). It refuses to replace an existing output. Inspect the exported image in a document
column using its natural size and a maximum width of 100%. When an answer depends on small labels or
Viewer cards, supply a paste-ready Markdown image followed by a short caption. State the requested
names, outcomes, or conditions in ordinary document text.

Capture screenshots for a reproducible review when one of these applies.

- the compact finalizer includes `visualReviewRecommendation` for crossings or detours (advisory, not a delivery gate);
- the user explicitly requests an aesthetic or visual review;
- a template, renderer, or Viewer change needs visual regression evidence;
- a novel layout or browser diagnostic leaves low confidence;
- the run is selected for sampled audit or dogfood.

For the default standalone desktop viewer, measure 1440×900, 1600×1000, 1920×1080, and 2048×1320.
Require `document.documentElement.scrollWidth <= window.innerWidth` at every checked size. Prefer
`scrollHeight <= window.innerHeight`; accept page-level vertical scrolling only through the
Reader-declared readable exception defined above. At the largest checked viewport, inspect the
rendered composition for a conspicuous empty lower band: the main panel and necessary conclusion
cards should use the available height as a balanced whole, not collapse into a shallow strip. For
unexpected overflow, repair the authored composition by removing only genuinely redundant content or
compacting spacing before shrinking nodes, labels, or the main panel. Do not hide overflow, clip
content, introduce an internal diagram scroller, or reduce node/label typography to make the
measurement pass. Narrow/mobile containment may retain vertical page scrolling.

For an escalation, run `visual-check` on the current finalized artifact, inspect
its contact sheet with a capable image reader or human, and check both endpoint
themes, the default READ view, line crossings/corridors, label masks, node/card
fit, focus/search/passport closure, and export cleanliness. This review is
supplementary and never changes `browser_evidence`. An unconstrained browser
glance can support perceptual review only.

In a diagnostic or structured handoff, report one truthful optional-review
status:

- `visual_review: not_requested` — no review trigger applies; this is not a visual acceptance claim.
- `visual_review: passed` — only after inspecting the rendered artifact.
- `visual_review: skipped (image reader unavailable)` — a requested or triggered review could not run.
- `visual_review: failed` — with the concrete visible defect.

For an escalated review, use `correction_rounds: 0`, `correction_rounds: 1`, or
`correction_rounds: 2`; never exceed two focused correction rounds. When review
is not requested, use `correction_rounds: 0`. Never report
`visual_review: passed` without inspecting the artifact. If perceptual review
changes the candidate, rerun `finalize` because the previous specification and
artifact receipts are no longer current.

## Handoff receipt

For a requested diagnostic or structured handoff, derive the following details
from the existing receipts. Ordinary user-facing replies follow
[Output](../SKILL.md#output); this checklist is not a default chat response.

```text
diagram_type: <actual diagram type>
output: /absolute/path/to/file.html
specification_sha256: <receipt value>
artifact_sha256: <receipt value>
validation: <actual quality profile, check counts, errors, and warnings>
browser_evidence: passed|failed|skipped
visual_review: not_requested|passed|skipped (image reader unavailable)|failed
correction_rounds: 0|1|2
```

Derive `browser_evidence` only from the latest artifact-bound `browser-check`
receipt, normally the stage embedded by `finalize`. Record optional capture or
manual browser work separately with its artifact binding, viewport/theme scope,
and observations; never use it or `visual_review` to overwrite the automated
status.

Opening, preview status, Share Cards, and other viewer exports are not validation claims.

Finalize receipt publication uses the same identity-bound, no-clobber publisher and explicit
recovery records described above. The full and summary receipts must be distinct from the candidate,
artifact, delivery metadata, and browser receipt. Their targets must be absent or single-link
regular files; symlink receipt entries and hardlinked targets fail closed. A later claimant or
changed parent stops publication and remains untouched. Default receipt names share the physical
artifact namespace and are bounded for the host filename limit. The two receipts are published
individually, not as a crash-atomic pair; only a completed passing command is a successful handoff.
