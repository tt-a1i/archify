# Contributing to Archify

Archify is Agent-first: people describe systems, and the Skill, typed JSON, renderers, validators, and delivery receipts produce reproducible diagrams. Keep each contribution focused on one user-visible behavior or one tightly related delivery slice. Maintainers and Agents reviewing a PR or a revised head follow [Reviewing](REVIEWING.md).

## Choose the right path

- Renderer, validator, package, or Viewer defect: use the [bug report form](.github/ISSUE_TEMPLATE/bug-report.yml).
- Standalone community package: follow the [submission guide](community/README.md#submitting-a-package) and submit one metadata file to `dev`.
- Reproducible real-world diagram: use the [showcase form](.github/ISSUE_TEMPLATE/showcase.yml).
- Changes to generation, layout/routing, validation, interaction, performance, dependencies, tests, or other behavior require a related issue and explicit maintainer agreement on the problem, value, and intended scope before substantial implementation or a formal PR. Use the bug form for defects and the [improvement proposal](.github/ISSUE_TEMPLATE/improvement.yml) for changes. Link an existing issue or recorded maintainer decision when available; a second approval thread is unnecessary.
- Purely mechanical documentation corrections, such as typos or repairing a broken link to its intended destination, may go directly to a PR. Describe why the change is mechanical. Authoring instructions, new policy, behavioral documentation, and test changes are not exempt just because they are small or text-only.
- Security vulnerabilities: follow [SECURITY.md](SECURITY.md).

Agreement on direction allows implementation to proceed; final acceptance still depends on the implementation, user-visible results, and maintenance cost. Draft PRs may support early discussion but do not replace scope agreement.

Do not include secrets, access tokens, credentials, private repository content, personal data, or customer data in fixtures, logs, screenshots, artifacts, or package tests.

## Coordinate related work

These steps apply to contributors, maintainers, and Agents:

- Before implementing, search existing issues and open PRs for the same problem, including related fixes under review.
- On the relevant issue, state your intended scope. Link the agreed discussion in the PR; use a draft only when an implementation sketch helps that discussion. Apply the mechanical-correction exception above without a separate planning issue.
- If work is already in progress, discuss the remaining gap on that issue or PR and agree on collaboration, a distinct scope, or consolidation before starting an overlapping implementation.
- When consolidating, link both PRs, explain which contributions are retained, and preserve attribution through original commits or appropriate co-author credit. Close the superseded PR once the retained contribution and attribution are present in the continuing PR.

A scope comment signals active work, not permanent ownership. If work pauses or changes direction, leave an update; others can propose taking it forward in the same thread.

## Prepare a reviewable change

Start from the latest `dev` and target `dev` for fixes and features. Check whether its existing controls already solve the reported case. Record the comparison base and candidate head.

Use Draft for unresolved scope or early implementation feedback. At this stage, provide the smallest reproduction and relevant checks. Prepare broad integration evidence and generated artifacts once the approach is settled.

Before requesting final review, explain:

- The current-base trigger, intended outcome, and why the benefit justifies the implementation and ongoing maintenance cost.
- The changed behavior and shared callers, existing behavior that must remain stable, and any intended compatibility changes.
- The applicable checks, actual results, and reproducible evidence links.
- For visual, rendering, Viewer, authoring-prompt, or cross-module architectural changes, post before/after comparisons or an `archify-pr` change pack in a PR comment and link that comment from `Before/after evidence entry point`.

Use [the PR template](.github/PULL_REQUEST_TEMPLATE.md); link existing receipts or CI output instead of transcribing long logs. Classify impact by behavior and callers, not file extension or diff size.

## AI assistance and contributor responsibility

AI-assisted contributions are welcome. The same scope, evidence, and accountability requirements apply to contributors and maintainers, whether work is manual or delegated to an Agent.

Every PR must disclose whether AI was used. If used, name the tool(s), model when known, and the work they performed: investigation, design, code, tests, review, or writing/translation. Identify affected areas rather than estimating a percentage of generated lines. If model identity is unavailable, say so. Translation-only use can be disclosed in one sentence.

A human contributor must review the submitted changes and explanation, understand the approach and its impact, and be able to explain the choices and answer review questions. Name that accountable person by GitHub handle when an Agent or bot submits on their behalf. Agents may prepare changes, run checks, and draft replies under that person's direction; they must not claim human review or check a personal confirmation without that person's explicit confirmation. Project-approved automated review comments remain advisory evidence, not human acceptance.

Describe the problem's origin honestly: observed usage, a reproducible defect found during inspection, a synthetic probe, or a proposed improvement. Code inspection can reveal valid bugs; do not present a constructed case as a naturally occurring Agent failure. AI-generated descriptions and replies must be checked for factual accuracy, kept concise, and reflect the contributor's understanding. Translation and editing assistance are allowed.

Link actual validation results in the existing Tests run / Visual evidence sections. Distinguish checks run by an Agent, CI, and human inspection; preserve failures and disclose untested areas. An AI review, a green test run, or a disclosure checkbox alone does not establish useful or correct behavior. Full sessions are required only where the agreed benchmark/evidence scope calls for them; do not upload unrelated private conversations or hidden model reasoning.

Maintainers may request missing disclosure or evidence, defer review, or close a PR that lacks agreed scope, cannot be explained by its contributor, or contains unverified claims. Give a specific reason and a route back through the relevant issue. Repeated submissions that ignore this feedback may be restricted. Evaluate observable conduct and evidence rather than guessing AI use from writing style or an automated detector. Do not bulk-close older PRs solely because they predate this disclosure field.

Policy references consulted on 2026-10-16: [Ghostty](https://github.com/ghostty-org/ghostty/blob/main/AI_POLICY.md), [LLVM](https://llvm.org/docs/AIToolPolicy.html), and [Astral](https://github.com/astral-sh/.github/blob/main/AI_POLICY.md). Archify's requirements are defined here; other projects' restrictions do not apply automatically.

## PR improvement check

Before requesting final review of a behavior-changing PR, assess the changed
behavior, direct callers, and affected tests with the project Skills:

- [test-value](.agents/skills/test-value/SKILL.md): use its implementation or
  pre-commit review mode to decide which tests to add, adapt, reuse, or retire.
  Protect user outcomes and real failure boundaries at proportionate cost.
- [simplify-codebase](.agents/skills/simplify-codebase/SKILL.md): use Focused
  Survey mode when the diff introduces or touches duplicate logic/state, dead
  paths, redundant layers, or another concrete complexity concern. Trace the
  relevant consumers before recommending a cut.

Keep this check within the PR's changed ownership boundaries. A conclusion of
“no worthwhile improvement” is valid. Pure prose or generated-only refreshes
with no behavior change may skip it; authored Skill instructions and behavioral
build inputs still need assessment. Apply proved improvements within the task's
existing authorization. Report changes that would retire a supported capability
or compatibility contract for maintainer decision.

Summarize useful findings, implemented improvements, or the reason for skipping
in the PR's existing problem/impact and test sections. Reuse applicable evidence
under [Choose evidence by impact](#choose-evidence-by-impact); this check adds no
separate audit report or CI gate. Repository instructions govern scope and
publication authority. Treat the two vendored Skills as read-only guidance in
ordinary PRs; update their pinned sources through a dedicated reviewed change.
See [Skill sources](.agents/README.md) for provenance and update procedure.

## Choose evidence by impact

| Impact | Typical change | Evidence to prepare |
| --- | --- | --- |
| Text or review policy | Explanatory prose, links, contributor/reviewer procedure | Check content, links, and consistency with affected templates or automation. No local renderer suite for repository-only prose. |
| Local behavior | One CLI path, focused test correction | Reproduction or rationale, affected tests, and relevant failure/compatibility cases. |
| Shared behavior | Geometry, text measurement, shared Viewer, evidence or delivery helpers | Trace callers; identify affected modes and contracts; compare fixed representative inputs on base and candidate, including relevant historical failures. |
| Contract change | Schema, defaults, validation acceptance, Skill or authoring instructions | Agreed scope and explicit allowed/preserved behavior, plus local/shared evidence appropriate to the implementation. |

Skill instructions, authored examples, build inputs, and generated-site sources are behavioral inputs even when they look like documentation. Policy changes need process review; runtime evidence depends on whether they affect runtime inputs.

Use the [local test commands](#local-setup-and-verification) to check the affected behavior. Use `pnpm test` for the core CLI smoke and `pnpm run test:full` when shared infrastructure, broad changes, or findings require wider coverage. Final review needs sufficient evidence for the impact above; relevant CI results can supply that coverage without repeating the same run locally. Identify the revision and coverage of reused results, and explain material gaps. Required remote CI and branch protection still apply.

Tests should protect a user outcome or a real failure boundary. Prefer rendered
content, successful interaction, preserved authored intent, and bounded work to
matching implementation source or freezing automatic layout coordinates. A
better automatic route, clearer copy, or equivalent refactor should not fail a
test merely because it differs from the old implementation. Delete redundant
source assertions when a behavior test owns that protection. Keep explicit
geometry, compatibility, accessibility, failure cleanup, and protection against
lost or corrupted output as observable contracts.

### Measuring test and CI improvements

Time the command developers actually wait for, before and after the change, on
the same machine with the same runtime, tools, and browser settings. Report
which cases ran or skipped. If the difference is close to normal variation,
repeat the comparison before claiming a speedup. For CI, use elapsed workflow
time to measure PR wait time and job timings to identify where time was saved.

When removing repeated work, identify the surviving check that would catch the
original failure. When narrowing a CI trigger, replay representative changed
paths on both sides of the rule. Verify that an unrelated edit skips the job,
an affected edit runs it, and shared or unknown inputs retain the coverage
they need.

### Real generation comparisons

For PRs that change diagram generation, select and link before/after evidence using the [real repository benchmark](benchmarks/real-repo-generation/README.md). Its initial rollout is an agreed three-PR pilot; record the selected scope or a justified exemption before running. Contributors supply the comparison and session records; maintainers review outcomes and sample evidence. Synthetic error injection alone does not establish real Agent benefit. Reuse unaffected evidence at its recorded revision.

### Cross-version corpus replay

Maintainers can compare deterministic output and quality metrics without changing normal PR CI:

```sh
node scripts/replay-corpus.mjs --base origin/dev --candidate . --limit 5
node scripts/replay-corpus.mjs --base origin/dev --candidate . --corpus path/to/corpus
node scripts/replay-corpus.mjs --base <ref> --candidate <dir> --types architecture,workflow --json replay.json --markdown replay.md
node scripts/replay-corpus.mjs --base <ref> --candidate . --browser-check --allow-diffs
```

The default mode needs no browser; `--browser-check` runs `finalize` with Chrome. Git refs use temporary detached worktrees, and differences fail closed unless `--allow-diffs` is set.

### CI by affected responsibility

For ordinary PRs targeting `dev`, configure branch protection with exactly these
four required checks. Each runs even if classification fails. Each validates
the plan and requires the work selected by `scripts/ci-scope.mjs` to succeed.

- `test (22)` requires affected suites, the public CLI smoke for product
  changes and all selected regression shards to pass.
- `webm-artifact` checks the results of the browser and WebM jobs.
- `zip-freshness` builds the candidate twice when packaging applies, compares the bytes and uploads `candidate-archify-zip` with a SHA-256 job output.
- `package smoke (ubuntu-latest)` verifies the candidate SHA and digest before
  testing the extracted package. Code Analysis and full scopes also check
  TypeScript 5.6.3 and 6.0.3 on Linux.

Ordinary `dev` PRs and pushes to `dev` use the same input rules. Node 18, 20 and
24 run for `package.json`, `pnpm-lock.yaml`, `archify/package.json` or
`test/core-smoke.test.mjs`. Native path, delivery-lock and TypeScript extractor changes also select
macOS and Windows package jobs. Windows portability runs for path, lock, Java,
shell and CI infrastructure changes. Website changes run parallel `website-verify` build/browser shards and a fail-closed `website` gate that compares per-file SHA-256 build manifests across shards before allowing deployment, including the checked-in language integration. On ordinary `dev` PRs and pushes, Cloudflare deployment inputs run the Cloudflare build, `check-cloudflare-output.mjs`, `deployment-target.test.mjs`, and targeted extensionless routing/language browser checks on shard 1 while keeping both Pages browser shards; exhaustive runs keep both Cloudflare browser shards and compare their build manifests. Optional checks should stay outside the four required names so a skipped matrix does not block a PR.

CI runs when a PR opens, reopens, receives new commits or gains or loses a
label. Each run supersedes earlier runs for that PR. Editing the title, body,
checkboxes or base alone leaves CI untouched. After retargeting, push a commit,
reopen the PR or change a label to run CI against the new base. Add `full-ci`
to request complete verification.

Every PR targeting a branch other than `dev`, every push to `main`, manual
CI runs, tag releases and Nightly require the full matrix regardless of changed
paths. It covers all four Node versions, six root and two Code Analysis shards,
six browser shards, WebM, all three package platforms, four Windows profiles
and both website targets. Release also runs the unsharded `test:full` before
publication. Only pushes to `main` can deploy the website.

Require PR branches to be up to date before merging into `main`. Require the
four checks above plus
`test (18)`, `test (20)`, `test (24)`, `package smoke (macos-latest)` and
`package smoke (windows-latest)`. PRs targeting other branches and pushes
to `dev` name the extra Node jobs `compatibility (18)`, `compatibility (20)`
and `compatibility (24)`. Even a change selecting both optional matrices
therefore needs fresh checks after retargeting to `main`.

Nightly runs at 19:00 UTC (03:00 Beijing time the next day) and supports manual
dispatch. The scheduled workflow must be on the default branch. It dispatches
`ci.yml` on `refs/heads/dev` via `workflow_dispatch` so scheduled runs always
execute `dev`'s current workflow definition and scripts instead of `main`'s
copy; `ci.yml` then resolves `dev` once and uses that commit for every
checkout and archive check. Each
fresh push to `dev` (`github.run_attempt == 1`) cancels the previous `dev` push
run; manual retries stay isolated so retrying an older run never cancels the
current `dev` tip. CI compares the new tree
with the last successful `dev` push so changes from cancelled runs stay in
scope. A missing or invalid push base, failed run lookup or failed comparison
selects the complete matrix. An invalid `dev` PR comparison fails classification.
Pushes to `main`, manual runs, releases and Nightly each have an independent
concurrency group.

Empty comparisons select the complete matrix. Unknown inputs, deleted root
tests and type changes select full Node regression. For nonempty `dev`
comparisons the extra matrices still follow their input rules. Renderer
changes select generated checks, browser suites for the affected families
and their shared callers, and packaging. Viewer and
shared renderer changes keep the full browser inventory. CLI dispatch and
maintenance changes select command regressions. Shared runtime, transaction
and unclassified CLI changes retain full regression. Changed tests run directly.

Changes confined to `archify/story/story-pptx.mjs` run Viewer and Story
presentation tests, the MCP export contract, browser and Story media checks,
generated checks and packaging. Edits to Story's CLI or process helpers still
select full regression and Windows checks.
Isolated Explainer presentation changes select Explainer Node and browser
suites. Changes confined to Code Analysis, Java binding benchmarks or root
Code Analysis tests can include `CHANGELOG.md`. They keep the
two module shards, root Code Analysis cases, Atlas browser suites and package
checks. Mixed changes with shared code or unknown paths select full regression.

The five root README languages, `CHANGELOG.md`, repository policy files
(including `CLAUDE.md`, `.coderabbit.yaml` and the PR template), the internal
`archify-review` Skill instructions and community badge assets use documentation
checks. README, changelog, policy and review Skill checks install root dependencies.
README and changelog changes verify release identity. README changes also run
the website entry-point contract. Review Skill changes run metadata and isolated
installation tests. Badge-only checks need no install.
The DeepSeek Harness README and docs contract run their own documentation
check. The separate DSH workflow covers the adapter and distribution. Mixed
product changes retain the applicable documentation checks.

## Product and compatibility contracts

- Existing schema-v1 typed JSON remains valid unless a reviewed change explicitly introduces a breaking rule and migration path.
- Preserve authored topology and intent; explicit geometry remains authoritative unless the contract says otherwise. Consult the [authoring contract](archify/references/authoring-contract.md) and relevant renderer documentation for details.
- `standard` preserves broad compatibility. A new `showcase` failure must identify a real, repairable defect and avoid rejecting necessary routing.
- Agent-facing failures belong in `diagnostics[]`: use a stable `code`, precise `subject`, concrete `evidence`, and executable `supportedFixes`. Preserve non-zero CLI exits and machine-readable receipts for failed stages.
- A validation rule expressing taste should begin with evidence or a warning. Before making it a hard error, check legitimate obstacles, shared ports, explicit routes, nested boundaries, and existing examples.
- Keep one canonical contract per behavior. Link the existing source instead of copying CLI stages, receipt fields, or error tables.

## Local setup and verification

To avoid downloading historical binary blobs when cloning this repository, prefer a blobless partial clone (full Git history, blobs fetched on demand) or a single-branch shallow clone:

```sh
git clone --filter=blob:none https://github.com/tt-a1i/archify.git
# Or start directly on dev:
git clone --filter=blob:none --branch dev https://github.com/tt-a1i/archify.git
# Or inspect only the latest snapshot:
git clone --depth=1 --single-branch https://github.com/tt-a1i/archify.git
```

Use the pnpm version pinned in the root `package.json`. On a machine with Node and npm, `npm install --global pnpm@12.21.0` installs that version. A root install provisions the repository tests, renderer and Code Analysis. Run `pnpm --dir website install --frozen-lockfile` for the separate website workspace. Its dependency changes can run website CI independently. The packaged Code Analysis module ships its parser and schema packages pre-bundled in `vendor/`; after changing those pinned versions, run `pnpm run build:vendor` in `archify/modules/code-analysis` (CI checks freshness).

```sh
pnpm install --frozen-lockfile
pnpm test
pnpm run test:focus test/geometry.test.mjs
```

For the development loop, select the files covering the changed behavior with
`pnpm run test:focus test/<name>.test.mjs [test/<other>.test.mjs ...]`.
This runs only those suites, without the generated-output checks or golden pass.
It requires at least one file and rejects unknown files rather than silently
running the full suite. Paths are relative to the repository root; absolute
paths also work. Use `--list` with the same selection to inspect it without
running tests. A focused pass is evidence for that selection only.

Run `pnpm run test:changed` to select local checks from staged, unstaged, and
untracked files Git reports using the same ownership rules as CI. Add
`--base=origin/dev` to include commits since the branch diverged. It runs
affected Node suites, focused browser selections, and directly changed suites
in the browser inventory. It lists other checks selected by CI, such as the
core CLI smoke or generated output checks. If the selection is empty or the
changes need wider verification, it exits with guidance on choosing the
relevant checks. For local edits to `test/helpers/*.mjs`, it follows imports
back to the consuming suites before applying the usual ownership rules.
An unknown helper still requires broader verification.

For repeated local runs, use `pnpm run test:fast` with optional exact test
files. It runs the root Node inventory by default. Only successful files with
no skips or pending tests and identifiable inputs can be reused. Dynamic or
external inputs can force a rerun. Renderer tests can depend on the entire
`archify/` tree. Name filters, Chrome and instrumentation bypass reuse.

Only ordinary PRs targeting `dev` can restore and reuse Node results. CI
keeps separate keys for each root shard and for affected core tests. Pushes
to `dev` seed those keys for future PRs. They set `ARCHIFY_TEST_CACHE=1`, `ARCHIFY_TEST_CACHE_CI=1`
and `ARCHIFY_TEST_CACHE_WRITE_ONLY=1`, execute every selected file cold and
save eligible results only after success. Root shards start from a fresh
private directory; core seeds restore the prior trusted `dev`/`main` core
archive first (still running every selected file cold) and publish the merged
archive only when this run wrote or refreshed at least one entry, so a narrow
`dev` push never shadows older core entries.
Pushes to `main`, other PR bases, `full-ci`, manual runs and releases run cold
without restoring or saving test results. Keep `test:full` for complete verification.

The root runner also accepts `--cache` or `ARCHIFY_TEST_CACHE=1`. Use
`--no-cache` to override either. Results live under the system temporary
directory, separated by checkout. Set `ARCHIFY_TEST_CACHE_DIR` to a directory
outside the checkout to change the parent. Run
`node scripts/run-tests.mjs --clear-cache` to clear this checkout's entries.

To narrow a large file further, add a quoted Node test-name pattern (Node 18.11+):

```sh
pnpm run test:focus test/cli.test.mjs '--test-name-pattern=cli: validate'
```

Nested tests follow Node's filtering rules: include their parent test names in
the pattern as well. Check the reported pass/skip counts for the intended cases.

| Command | What it establishes |
| --- | --- |
| `pnpm test` / `pnpm run test:core` | Ten diagram types run through the public CLI, frozen v1 inputs remain usable, delivery receipts bind the actual files, and failed delivery preserves the previous artifact. No browser or perceptual acceptance is implied. |
| `pnpm run test:focus test/<name>.test.mjs` | Only the selected behavior or regression. |
| `pnpm run test:generated` | Viewer, brand marks, validators, release identity, and checked-in examples match their authoritative sources. Freshness does not establish visual quality. |
| `pnpm run test:full` | Generated checks, the Code Analysis module suite, and every discovered root Node test file, including the detailed process, filesystem, installation, and failure matrices. |

The Node 18, 20, and 24 compatibility lanes run the same core product smoke via
`test:compat`. Detailed fault-injection matrices run on canonical Node 22 when
their responsibility is affected and in complete verification. The separate
browser, WebM, Windows, and package gates retain their distinct claims. Do not
repeat an unchanged complete run locally just because CI is also running it.

For full CI, Node 22 runs the root suite across six shards with
`node scripts/run-tests.mjs --shard=1/6` through `--shard=6/6`. Shard 5 also runs
generated checks and the Hermes adapter contract. Two parallel jobs provision
the Code Analysis tools and share the module suite. From `archify/modules/code-analysis`
run `node ../../../scripts/run-code-analysis-tests.mjs --shard=1/2` and
repeat with `--shard=2/2`. Shard 1 checks generated Python and vendored packages. Shard 2
shares Go and Rust helper builds. The `test (22)` check requires every selected
job to succeed. For isolated Code Analysis changes, an `affected` job runs
the CLI smoke and affected root tests alongside the two module shards.
`test (22)` requires all three and skips a second setup. For other core
changes it runs those checks directly. When selected, Node 18, 20 and 24
compatibility checks start after classification, in parallel with regression.
`--list --shard=1/2` shows the selected files; shards cannot
be combined with explicit files or test-name filtering. Locally and in tagged
releases, `pnpm run test:full` still runs the complete inventory without sharding.
When adding or splitting heavy suites, update `shardFirst` in
`scripts/run-tests.mjs`, `scripts/run-code-analysis-tests.mjs` or
`scripts/run-browser-tests.mjs` to spread slow suites across shards. Keep the
three Architecture layer suites apart. In the full browser inventory, keep
the two locale and two Explainer suites on four different shards.
For ordinary CLI regressions that do not test process
startup, signals or custom environments, prefer `runFast()` from
`test/helpers/cli.mjs` over spawning a fresh Node process per assertion.

The Windows Node 22 lane owns the complete filesystem and fault-injection
matrices across `--controlled` and two duration-balanced contract/portability
shards (`--shard-1`, `--shard-2`). Node 24 runs the core CLI smoke instead of
repeating those matrices. CI starts the Windows portability runners for affected
changes and complete verification. Both lanes, including tagged releases, still
run the controlled case-sensitive NTFS, UNC, extended-path, and 8.3-path
scenarios. Use `node scripts/run-windows-path-tests.mjs --list` (or `--smoke
--list`) to inspect the selected groups without running tests or creating Windows
fixtures.

The test runners accept `--concurrency=N` to tune the number of simultaneous
test files on Node 18.19+, for example `pnpm run test:focus test/geometry.test.mjs --concurrency=4`. Headless
repository and compatibility runs default to the available CPU count, capped
at 8. Setting `ARCHIFY_CHROME` keeps the ordinary repository runner at 2.
The root `test:browser` gate defaults to 4 with shared Chrome and 2 with independent processes.
Older Node versions that lack this concurrency option retain Node's default.
Compare timing and results on the same machine before increasing concurrency;
browser tests can become slower or unstable under CPU contention.

Test through public behavior such as `render`, `validate`, `deliver`, `visual-check`, or final SVG/HTML. Behavioral fixes should include a regression that demonstrates the original failure. Private helper checks can supplement that evidence.

For geometry and layout changes, use the smallest redacted JSON reproduction, relevant checked-in examples, and frozen compatibility fixtures. Compare base and candidate with the same input and browser conditions. Identify intended changes and investigate unexpected ones; updating golden files alone does not establish visual or compatibility acceptance.

A visual PR must provide enough evidence to evaluate whether the intended user value was achieved, using screenshots, recordings, or reproducible steps. Keep viewport, theme, preset, diagram mode, zoom, and page state comparable. Report automated or browser evidence separately from perceptual review. Attach PR screenshots and recordings to the pull request description/comments or CI artifacts rather than committing binary media into `docs/evidence/`. Non-visual changes may omit the Visual evidence section.

### PR evidence comment and `archify-pr`

Keep visual comparisons and change diagrams in one unified place—a **PR comment**—for both maintainers and external contributors, and link that comment from the PR template's `Before/after evidence entry point`:

- **Visual, rendering, Viewer, or authoring-prompt changes:** post before/after comparison evidence in a PR comment (screenshots, recordings, or a GitHub PR Artifact comparison page linked from the comment).
- **Cross-module architecture, state-machine, or contract changes:** use `archify-pr` (`--target comment`) to post a change pack in a PR comment. When the caller has repository write access, `pr attach` publishes interactive GitHub PR Artifacts and links them in the comment; for fork contributors without PR Artifact write permission, `pr attach` automatically falls back to inline static diagrams in the same PR comment.
- **Exemptions:** purely mechanical documentation corrections, copy/translation edits, small single-point fixes, and test-only changes do not need diagrams or PR Artifacts.

[archify pr: ask, target=comment]

Static SVG/XML checks cannot establish browser layout, font settling, or interaction behavior. When the adaptive reader or Viewer layout changes, run the real browser test from the repository root with Chrome available:

In a POSIX shell:

```sh
ARCHIFY_CHROME="/path/to/chrome" pnpm run test:browser test/desktop-reader-browser.test.mjs
```

In Windows PowerShell:

```powershell
$env:ARCHIFY_CHROME = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
pnpm run test:browser test/desktop-reader-browser.test.mjs
```

Replace the example Chrome path with your installed executable's path. In
PowerShell, the environment variable remains set for the current session.

A browser test skipped because Chrome was unavailable is **skipped**, not passed. Follow [the delivery contract](archify/references/delivery-contract.md) for visual evidence, receipts, and failure stages. Successful validation, atomic delivery, browser checks, and perceptual review establish different claims.

PR CI and tag releases run the same browser regression gate:

```sh
ARCHIFY_CHROME="/path/to/chrome" pnpm run test:browser
```

This command requires a usable Chrome/Chromium and fails when none is available.
The root and website browser gates share a headless Chrome process over a
private, token-authenticated local IPC daemon (`--remote-debugging-pipe`)
across files in one invocation. Each browser instance uses a separate incognito
context. Suites that need desktop pointer settings share a second process. Set
`ARCHIFY_CHROME_NO_DAEMON=1` to compare with independent processes. Tests requiring a fresh profile, process or uncontested compositor (such as
`MediaRecorder` WebM capture) should pass `{ isolatedProcess: true }` to
`ChromeVisualBrowser` or `desktopBrowser`. Suites that dispatch cross-frame
`Tab` or keyboard navigation under shared Chrome should enable
`Emulation.setFocusEmulationEnabled`, and layout assertions after scrolling or
resizing should await real settlement signals (such as
`Archify.layoutStability.whenStable()`) rather than fixed delays or frame
counts. Custom launchers and environments always use the dedicated DevTools
pipe.

The root gate's maintained file list is in `scripts/browser-test-inventory.mjs`; add new browser
suites there so both workflows keep the same coverage. Website browser suites
support `pnpm --dir website run test:browser --list` and `--shard=1/2` /
`--shard=2/2`, while omitting `--shard` runs all ten files locally. `pnpm run test:full`
retains optional browser skips. `pnpm run test:webm` runs the Viewer artifacts
and Story media checks. Website CI runs the built site navigation and
language continuity checks via `pnpm --dir website run test:browser`.

On Ubuntu the browser jobs use preinstalled Google Chrome 120 or newer when
available. The pinned setup action installs stable Chrome and dependencies as
a fallback. WebM verifies sandbox startup and installs FFmpeg only if absent.

PR CI divides broad browser coverage into six disjoint file shards. Atlas-only
client changes run the Code Analysis browser inventory, the related Node suites,
and package validation. Shared and mixed browser-impacting changes keep the full
browser inventory. When a change touches only tests already in the browser
inventory, Chrome runs the changed suites, including their Node-only cases. Up
to four such suites share one job. Larger selections use two shards for 5–6
files, three for 7–9 and four for 10 or more. Atlas keeps four shards.
Deleted, renamed, or type-changed root test files trigger full Node regression.
Changes confined to known Viewer interactions run the Viewer artifact checks,
including live WebM decode. Rebuilt Viewer HTML, golden files and the package
still go through the generated-output and package checks. Story-only changes
run Story's media checks with FFmpeg. Shared Viewer CSS, shell, export and motion
changes keep both media checks. To run one group locally, pass `viewer` or
`story` to `node test/webm-artifact.smoke.mjs`.
When selected, Story media runs the Story browser file with FFmpeg. The browser
shards retain that file when Story media is outside the change scope.
The required `webm-artifact` check validates the scope and requires each media job
to pass when selected or be skipped when outside the scope. Tag releases cover
the full browser inventory across the browser and WebM commands. An unqualified
`pnpm run test:browser` selects the full browser inventory.
`--list --shard=1/2` lists a shard without requiring Chrome. Shards cannot be
combined with explicit files or test-name filtering; every selected file runs
in exactly one shard, and every executing shard still requires Chrome.

Browser suites included in ordinary Node runs do not probe for an implicit
system Chrome. Set `ARCHIFY_CHROME` only when those Node-only cases should also
execute real Chrome integrations; an empty or invalid explicit path fails
instead of falling back. The canonical regression suite, Node compatibility
matrix, and required browser gate establish their respective coverage, so do not
repeat an unchanged complete run locally. Reuse the applicable final-head CI
results instead of repeating an unchanged full suite locally.

## Packages and generated artifacts

Viewer maintenance starts in [`viewer/`](viewer/README.md). Edit its source
files, then run `pnpm run generate:viewer` from `archify/`; the delivered template
is generated and its freshness is checked by `pnpm run test:generated` (also part
of `test:full`).

Published artifacts must be reproducible from tracked content. Use a tracked-only, symlink-safe staging path or explicit allowlist, with negative coverage for untracked files and external symlinks. Test the extracted package outside the repository on the affected advertised hosts.

Review source and focused tests before regenerating artifacts. Regenerate only outputs whose authoritative inputs changed, from the final combined source:

```sh
node scripts/build-gallery.mjs
scripts/build-zip.sh /tmp/archify-contrib.zip
```

Canonical ZIP bytes require official Node 22 with bundled zlib `1.3.1-e00f703` (for example, the official Node 22.23.5 distribution). The builder rejects other Node majors and zlib versions before staging or replacing an archive. A distribution linked against system zlib can produce different bytes even at the same Node version; check the actual executable with `node -p 'JSON.stringify({ executable: process.execPath, node: process.versions.node, zlib: process.versions.zlib })'`. This packaging constraint does not change the Skill runtime's supported Node range. When updating the canonical toolchain, verify reproducibility against independent clean builds.

Keep `archify.zip` out of Git. Installation and discovery tests build temporary samples from tracked Skill files with the same stager and ZIP writer, or use `ARCHIFY_PACKAGE_ARCHIVE` to test a specific file. These tests check package content on supported runtimes. Only the canonical builder verifies release bytes. For installation tests on older Node versions, point `ARCHIFY_SKILLS_NODE` at Node 22.20+ for the external Skills CLI.

Skill runtime, schema, renderer, and published Skill-instruction changes require checking ZIP reproducibility. Website staging rebuilds the Gallery and cases marked `render` from source. Keep these outputs out of Git. Run `pnpm --dir website test` to build and verify the published site.

### Publishing a source-backed architecture case

Keep the authored `docs/cases/<slug>.architecture.json` and its generated
`.architecture.evidence.json` together. Register the public input and HTML URL
in `website/src/data/published-cases.mjs` with `render: 'architecture'`.
Snapshot policy v1 covers files in a single public GitHub repository at a
full lowercase commit SHA. Use the canonical HTTPS URL, repository-relative
paths and built-in brand presets. After any input edit, including whitespace,
refresh from a local checkout with that origin and commit available.

```sh
node scripts/case-evidence.mjs --refresh mco-runtime --repo-root /path/to/mco
node scripts/case-evidence.mjs --check
pnpm --dir website test
```

Review the source links and warnings. A comment-only citation cannot establish
executable behavior. The offline check binds exact input bytes and validates
the evidence structure. PR admission independently fetches the pinned commit,
trees and cited blobs for added or modified pairs, then compares the complete
verifier result including warnings with lazy Git fetches disabled. To reproduce
that network check for one case, run `node scripts/case-evidence.mjs --admit mco-runtime`.
An unavailable upstream fails admission. Ordinary site builds and deployments
use local files only. The installed CLI still requires `--repo-root` and never
reads these snapshots.

List regenerated files and explain freshness when an affected output is left unchanged. Changes that do not affect generated outputs may omit that PR section. Resolve generated conflicts by rebuilding from combined source. Keep unrelated generated output out of the diff.

Treat published versions as immutable. Ordinary feature PRs do not change versions, tags, or distribution identities unless release work is explicitly in scope.

## Release checklist

The stable Release asset must match a deterministic rebuild from the tag. Through `v3.3.5` it must also match the ZIP committed in the tag. Only `v2.15.0` predates the deterministic builder and uses the tagged ZIP alone for byte comparison. Tags after `v3.3.5` must omit the root ZIP.

Use this single checklist in the release PR or its linked release record. Link evidence at each stage; mark an item complete only when its stated outcome is verified, or record an explicit deferral with an owner, reason, and follow-up. PR completion, release publication, Pages deployment, and updates to live installations are separate outcomes. Existing gates in [CI](.github/workflows/ci.yml) and the [release workflow](.github/workflows/release.yml) already cover release identity, ZIP freshness, installation parser/real Skills CLI tests, three-platform package smoke, browser checks, and the published manifest's actual Release ZIP. Reuse those gates and their receipts rather than creating another release pipeline.

1. [ ] **Scope and revision.** Record the intended version/channel, release scope, final source SHA, comparison base, release notes, known issues, and required integration follow-ups. Follow the `dev` trial-use → `main` promotion process below. Pin evidence to its tested SHA; refresh the record when the candidate changes.
2. [ ] **Identity and build.** Verify package/Skill identity and generated outputs using the candidate revision's existing checks. Use the canonical Node/zlib toolchain above for `scripts/build-zip.sh`; confirm two clean builds match byte for byte. The release workflow extracts and smokes the exact `archify.zip` it uploads to GitHub Releases. Do not change versions or regenerate unrelated artifacts in ordinary feature PRs. Preserve the previous stable manifest until the new stable Release exists.
3. [ ] **Final-head validation.** Account for the latest target base and verify required CI at the final candidate: identity and ZIP gates, schema/renderer tests, installation parser and real Skills CLI discovery, package smoke on Linux/macOS/Windows, browser/WebM checks, and affected website checks. Record run URLs, SHA, real-use evidence, and any skipped or unavailable checks; an earlier green head or zero checks is not final acceptance. Use commands from that revision's manifests/workflows: current `dev` installs root and renderer dependencies and runs `pnpm run test:full`, `pnpm run test:browser`, and `pnpm run test:webm` at the repository root (see [Local setup](#local-setup-and-verification)); older `main`/release revisions may run these from `archify/`. Website commands run in `website/`. Do not transplant a command or its working directory across revisions without checking.
4. [ ] **Authorized publication.** Confirm authorization for the exact release version/channel and source SHA before pushing a release tag. Stable `v<version>` tags must be annotated and resolve to the verified commit; the workflow checks tag/package identity and the release channel. Verify the resulting GitHub Release and its `archify.zip` asset, digest, and expected stable/prerelease status. Do not overwrite existing versions, tags, or assets to repair a release. Installing or updating a user's live installation requires its own authorization.
5. [ ] **Manifest, website, and integrations.** After the stable Release exists, publish `docs/skill-updates/archify/stable.json` in a follow-up commit through the normal branch process. Retain the `published-update-manifest` result that verifies the Release asset digest, annotated tag time, tagged Skill tree and deterministic rebuild from the tag; wait for the gated `main` Pages deployment. Note that this gate verifies the Release asset at deployment time: if GitHub immutable releases are not enabled, replacing an asset after deployment will not automatically re-trigger verification, so maintainers must never replace published assets and must enable/verify immutable release before public rollout. Development/prerelease tags do not advance the stable notifier. Complete the [DSH synchronization checklist](#release-checklist-dsh-synchronization) or record an explicit deferral. Evaluate other integrations by their actual distribution mechanism: [Hermes](integrations/hermes-agent/README.md#install-shows-up-in-available-skills) installs the main Skill identifier; do not invent a separate Hermes release simply because Archify changed. Record any documentation/compatibility update or indexing lag that needs follow-up.
6. [ ] **Public acceptance and closure.** Check the public download and advertised installation/discovery paths against the released artifact in an isolated environment, without changing live user installations. Verify the public stable manifest, Pages version, installation instructions, and community catalog source/evidence/compatibility links describe what users can actually obtain; distinguish published, pending, and explicitly deferred integration versions. Record the final release/tag/SHA, asset digest, CI and deployment receipts, public acceptance result, and every remaining owner/follow-up. Only describe each channel as complete after its own verification.

> **Update-notifier concurrency & fencing rationale (archived from the retired v0.1 design proposal):** Coordination directories under the version-sharded cache form an append-only local journal (`reserved`, `committed`, `fenced`, `cancelled`, `retired-claim`, `discarded-claim`) so concurrent writers never run recursive cleanup or reuse generations. Generations order commits while the fixed `active-claim` serializes network fetches: a writer promotes its prefilled claim only when absent, checks freshness/token before fetching, and leaves claim retirement to the next writer after terminal generation or the 30-second hard lease expires. A higher generation fences all lower `pending-*` directories before re-reading the highest `committed` snapshot and atomically promoting its own state, so stale owners cannot overwrite newer commits.

### Release checklist: DSH synchronization

For every Archify release, record the DSH decision in the release PR or its linked follow-up. The Skill source is pinned: releasing Archify or updating `main` does not update the DSH package or existing installations. Use the [DSH release maintenance procedure](integrations/deepseek-harness/README.md#release-maintenance) for commands and host requirements.

- [ ] Assess whether the release needs a DSH update. Record the selected Archify source/version and plugin version, or an explicit deferral with its reason and follow-up. The plugin has its own version sequence; it need not match Archify's version.
- [ ] For a host-version change or compatibility report, complete the [host migration review](integrations/deepseek-harness/README.md#host-migration-review): pin official source tags/commits and registry identities, inventory the adapter's actual API/configuration touchpoints, and check the target host's compatibility checker (including prerelease semantics). Record applicable changes and gaps in any community reference; a heuristic scan or an accepted peer range is not support evidence. Do not widen peers or add exemptions merely to make installation pass.
- [ ] If syncing, update `integrations/deepseek-harness/release.json` to a full immutable `sourceCommit` and matching `skillVersion`; retain or deliberately update the exact tested DSH host version. Check both `archify/package.json` and `archify/skill-release.json` at that source. Identify any fixes included after the Archify version tag.
- [ ] Commit the adapter inputs before packing. Inspect the actual `.tgz`, including `release.json`, the bundled Skill version/content, license notices, and dependency exclusions; run the package contracts and real distribution acceptance (isolated install, discovery/load, installed Skill smoke, and uninstall). Before plugin publication, complete the DSH workflow's three-platform adapter release gate on the candidate commit and retain its receipts.
- [ ] Record a support-evidence matrix with the plugin version/tarball digest, bundled Skill source/version, exact host and command source, OS/Node, profile, update mechanism, host running/exited state, date, and evidence link. Separate clean install, load, CLI smoke, same-profile upgrade, and uninstall outcomes. Reuse unchanged evidence under its original identity; CLI acceptance does not validate Electron Desktop or an in-process third-party updater. Keep untested platforms and externally reported failures explicit before changing the support statement.
- [ ] Record publication separately from PR completion: verify the tested npm tarball/version and `archify-dsh-v<plugin-version>` tag, then align the integration README, public README install commands, and `community/packages/archify-dsh.json` with what users can actually obtain. Keep published and pending versions distinct while unpublished; never describe a prepared bundle as publicly available.
- [ ] Treat plugin publication and updates to users' live installations as separate authorized actions. Do not replace an existing version/tag or silently publish as part of the Archify release.

### Release checklist: release video (optional)

A release video is optional and never blocks a release. Consider one for a feature release; a patch release usually reuses the video of the feature release it follows. Record the decision in the release PR or its linked follow-up, with a reason when there is no video.

- [ ] Edit and render the video in the release film project ([`tt-a1i/archify-release-video`](https://github.com/tt-a1i/archify-release-video)), not in this repository. Check that every product claim, PR number and source citation in it matches the release, and that the install command matches the current README.
- [ ] Add the video after the GitHub Release exists. Releases are immutable, so it cannot be attached as an asset; release notes stay editable. A maintainer drags the English video into the release notes editor on GitHub to obtain a `https://github.com/user-attachments/assets/…` link, then puts a short video section at the top of the notes and leaves the generated notes below unchanged.
- [ ] Open the release page signed out and confirm that the link resolves and the page shows a video player; an uploaded link stays private until saved public content references it. When a later patch release becomes Latest, add the same section to its notes.
- [ ] Treat social posts as separate authorized actions; a release is complete without them.

## Final integration and follow-up

`dev` is the integration and trial-use branch; `main` is the stable branch. Integrate reviewed changes into `dev` first. Promote a tested batch from `dev` to `main` through a separate PR after maintainers have used it on real diagram tasks and confirmed stability. Record the tested revision, usage evidence, and unresolved issues in that PR; passing CI alone does not establish trial-use acceptance. Keep Pages deployment on `main` and formal releases on version tags.

Refresh the target base branch and the PR head before final integration; account for relevant base changes and resolve conflicts. Rerun local checks whose evidence was invalidated. Unchanged evidence may be linked with its original revision and reuse rationale; do not relabel it as a new-head run. Verify that required remote CI actually ran on the final head and obey branch protection; zero checks is not green.

On revision, summarize what changed since the reviewed head and which findings it addresses. This lets reviewers focus on the new diff and outstanding decisions.

Showcase submissions should include the prompt, agent/client, model, Archify version, redacted JSON, artifact, receipts, and truthful visual-review status. Maintainers may request a smaller safe reproduction. Preserve attribution; showcase acceptance is not a controlled model-quality benchmark.

## Automated review

CodeRabbit provides advisory feedback under the repository [configuration](.coderabbit.yaml). Answer with relevant evidence or explain why a finding does not apply. Missing evidence is an unresolved claim, not proof of a code defect. Maintainers settle disputed scope; required CI and the maintainer's merge decision remain separate.

For retriggering or pausing reviews, use the official [review commands](https://docs.coderabbit.ai/reference/review-commands) and check the updated results. Bot assessments are snapshots at the stated revision; refresh stale checks after description or CI updates and read the latest evidence before repeating a request. Fork-CI approval requires a maintainer to inspect the proposed workflow/code changes; authors can link the waiting run.

## License

New contributions are submitted under the [Apache License 2.0](LICENSE), unless explicitly stated otherwise and accepted by the maintainers. Submit only work you created or have the right to contribute. Historical MIT contributions and third-party licenses remain in effect; see [NOTICE](NOTICE) and [LICENSE-MIT](LICENSE-MIT). Contributors retain copyright ownership; no copyright assignment is required.
