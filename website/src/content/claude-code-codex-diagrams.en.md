# Architecture & Flowchart Diagrams in Claude Code, Codex & Cursor

**Short answer — what is the best diagramming workflow for AI coding agents?** Install the open-source **Archify** skills (`archify` + companion `archify-pr`, Apache-2.0) once in **Claude Code**, **Codex CLI**, or **Cursor**. From the same local skill pair, you can run three distinct engineering workflows without learning Mermaid/PlantUML DSL: (1) turn plain-language specs into **interactive flowcharts** with offline `Shift+E` Direct Edit, (2) turn a codebase into a **source-cited architecture map** paired with 8-language local static Architecture Diagnosis, and (3) turn a **Git PR or GitLab MR diff** into an annotated walkthrough backed by `archify-action` CI drift checks.

If you are deciding whether to keep inline Mermaid or migrate crowded retry loops, read the [Mermaid alternative guide](mermaid-alternative.html) alongside these playbooks.

<span id="install" class="section-anchor" aria-hidden="true"></span>

## Verified install commands & skill scope (Claude Code, Codex, Cursor)

Every command below installs **exactly two skills** from the canonical `https://archify.si` source (`npx -y skills@latest add https://archify.si --list --full-depth` should list `archify` and `archify-pr` only). If `archify.si` times out, swap in the GitHub source `tt-a1i/archify`.

| Agent | Verified install command (global copy) | Scope & directory notes |
| --- | --- | --- |
| **Claude Code** | `npx -y skills@latest add https://archify.si --skill archify --skill archify-pr --agent claude-code --global --copy --yes` | Global: `~/.claude/skills/`. Omit `--global` for project-only `.claude/skills/`. Full renderer + validation workflow. |
| **Codex CLI** | `npx -y skills@latest add https://archify.si --skill archify --skill archify-pr --agent codex --global --copy --yes` | Global: `~/.agents/skills/`. Omit `--global` for project-only `.agents/skills/`. Full renderer + validation workflow. |
| **Cursor** | `npx -y skills@latest add https://archify.si --skill archify --skill archify-pr --agent cursor --global --copy --yes` | Global across repos with `--global`; omit `--global` to scope skills strictly to the current repository. |

*(Other switcher IDs supported by the same CLI: `opencode`, `github-copilot`, and `devin` — omit `--global` for Devin on native Windows. See [Start](start.html#install) for the full 6-agent matrix.)*

### What each installed skill owns

- **`archify` (core Skill):** All **10 native diagram types** (`architecture`, `workflow`, `sequence`, `dataflow`, `lifecycle`, `erd`, `class`, `tree`, `timeline`, `waterfall`), conclusion-first **one-page explainers** (4 visual styles), **local Architecture Diagnosis** (`code-analysis`), **offline `Shift+E` Direct Edit** HTML output, **8 SVG presets** (4 hand-drawn), **10 Viewer locales**, `.excalidraw` export, and Story video / CLI `.pptx` decks.
- **`archify-pr` (companion PR/MR Skill, requires `archify`):** Evaluates diff materiality (`pr preflight`), marks `added` / `modified` / `removed` changes on diagrams, generates light/dark SVGs for GitHub PRs or animated Story SVGs for GitLab MRs, and runs safe `--dry-run` previews before `pr attach`. It never issues automatic `SAFE`, `LOW RISK`, or `MERGEABLE` verdicts.

Always verify the installation with the doctor command reported for `<installed-path>`:

```bash
node <installed-path>/bin/archify.mjs doctor
```

<span id="workflow-flowchart" class="section-anchor" aria-hidden="true"></span>

## Workflow 1: Prompt → interactive flowchart (zero DSL, offline `Shift+E` edit)

Use this workflow when designing a payment retry path, approval handoff, or incident runbook before writing code. No repository is required — the agent only needs file read/write access and Node.js.

### Copyable prompt (payment retry & failure paths)

> Use Archify to create an interactive workflow diagram for our checkout payment flow across three lanes: Review, Checkout, and Payments. Include Submit order, Risk screen (`Clear` vs `Escalate`), Manual review (`Approve`, `Reject`, `Incomplete` → Collect proof → `Resubmit`), Request payment, Bank response (`Paid`, `Retryable` → Back off → `Retry`, `Final` → Log failure → Cancel order), Issue receipt, and Release order. Do not invent retry counts or SLA durations. Run finalize with browser checks and save both the typed JSON and standalone HTML.

### What makes this distinct from Mermaid text

- **Path isolation for reviewers:** Open the generated HTML locally, click `Cancel order`, and trace upstream to confirm both `Reject` and `Final` paths terminate cleanly without re-entering `Request payment`.
- **Offline `Shift+E` Direct Edit:** After generation, teammates can press `Shift+E` (or click `Direct Edit` in the Viewer toolbar) to tweak box positions with magnetic alignment guides, adjust styling across multi-selected nodes, undo/redo/reset, and press **Save** (`Ctrl`/`⌘` + `S`) before **Done** to persist the edited standalone HTML — without invoking Claude Code, Codex, or Cursor again.
- **Visual preset & whiteboard handoff:** Switch among 8 SVG presets (`classic`, `signal-flow`, `blueprint`, `editorial`, plus hand-drawn `sketch`, `pastel`, `playbook`, `notebook`) or export offline `.excalidraw`:

```bash
archify export-excalidraw checkout.workflow.html checkout.excalidraw --theme light
```

See the checked 12-node example in [`mermaid-migration.workflow.html`](cases/mermaid-migration.workflow.html) (and its full replay metrics in [Mermaid Alternative](mermaid-alternative.html)).

<span id="workflow-codebase" class="section-anchor" aria-hidden="true"></span>

## Workflow 2: Codebase → source-cited architecture map + local diagnosis

When onboarding onto an unfamiliar service or reviewing coupling before a refactor, point your agent at a specific request path instead of asking it to "draw everything." Archify pairs authored architecture diagrams with **local deterministic static Code Analysis** (zero LLM token cost for dependency extraction).

### Copyable prompt (pinned codebase walkthrough)

> Read this repository at the current revision and use Archify to map the runtime path for [specific request or job]. Bind every key component and arrow to exact source file paths and line numbers (arrow source provenance), record the inspected commit SHA, and mark unknown deployment boundaries explicitly instead of guessing. After finalizing the architecture diagram, run Architecture Diagnosis so we can inspect dependency cycles, coupling hotspots, and layer-rule breaks.

### Local CLI step (8 language adapters)

```bash
node <installed-path>/bin/archify.mjs code-analysis prepare <repo-root> \
  --out <analysis-dir> \
  --language ts \
  --ir <architecture.json>
```

| Adapter flag | Scope & prerequisite |
| --- | --- |
| `ts` | JavaScript & TypeScript (built-in, no extra toolchain) |
| `py` | Python 3.8–3.15 including PEP 810 `lazy import` (built-in) |
| `java` | Java static analysis (built-in) |
| `kotlin` | Kotlin tolerant recursive-descent parser — **no JDK/kotlinc required** |
| `go`, `rust`, `c`, `cpp` | Local analysis supported; requires each language's own toolchain |

The output `repo.analysis.html` opens offline with a radial dependency star map (Atlas), rotatable 3D model, and ranked static findings linked straight back to source lines — with copyable fix tasks for your coding agent. Findings reflect static analysis of the working tree, **not runtime traces**. Explore a real pinned-commit walkthrough in the [MCO runtime case](cases/mco-runtime.html).

<span id="workflow-pr" class="section-anchor" aria-hidden="true"></span>

## Workflow 3: PR diff → interactive architecture change walkthrough

Use this workflow when a pull request changes request semantics, queues, locks, or module boundaries and reviewers need more than a line-by-line diff. For a real worked example across 4 tools, read the [Git architecture review on `tt-a1i/pr-lens-demo#5`](cases/git-architecture-review.html).

### Option A — Interactive agent workflow (`archify-pr`, GitHub & GitLab)

Ask your agent while preparing a PR/MR:

> Use `/archify-pr` to explain what changed in this branch relative to the merge base. Pin `baseSha..headSha`, mark added/modified/removed components with one hop of context, run `pr validate`, build the pack, and show `pr attach --dry-run` before publishing. Do not emit SAFE, LOW RISK, or MERGEABLE verdicts.

Under the hood, `archify-pr` runs `node <archify-pr-root>/bin/archify-pr.mjs`:

```bash
# GitHub PR (light & dark SVGs)
node <archify-pr-root>/bin/archify-pr.mjs pr build <pr-pack.json> --out-dir <out> --repo-root <repo> --json
node <archify-pr-root>/bin/archify-pr.mjs pr attach <github-pr-url> --manifest <out>/pr-pack.receipt.json --dry-run --json

# GitLab MR (one animated Story SVG in the chosen theme)
node <archify-pr-root>/bin/archify-pr.mjs pr build <pr-pack.json> --out-dir <out> --repo-root <repo> --platform gitlab --json
node <archify-pr-root>/bin/archify-pr.mjs pr attach <gitlab-mr-url> --manifest <out>/pr-pack.receipt.json --dry-run --json
```

Remove `--dry-run` only after reviewing the preview target and confirming whether to update a PR body block or sticky comment.

### Option B — Automated GitHub CI drift guard (`archify-action`)

For automated checks on GitHub Actions, use the shipped **`archify-action`** at `integrations/github-action/action.yml` (there is **no** Action named `archify-pr-action`):

```yaml
permissions:
  contents: read
  pull-requests: write    # required for sticky PR comments

# ... inside your job steps (after actions/checkout with fetch-depth: 0):
- id: archify
  uses: tt-a1i/archify/integrations/github-action@main
  with:
    mode: auto              # auto, compare, or code-analysis
    analysis-path: .        # enables source checks in auto mode (or narrow to src)
    language: ts            # bundled: ts, py, java, or kotlin
    preset: classic         # any of the 8 SVG presets
    theme: both             # light, dark, or both
    fail-on-drift: 'true'   # fail on regressions, new warnings, or undeclared deps
    comment-pr: 'true'      # sticky PR comment using comment-id
    comment-id: architecture
    github-token: ${{ github.token }} # omit for a dry run (no comment posted)
    # preview-base-url: https://your-hosted-previews.example/archify/
```

Two important contract details from [`integrations/github-action/README.md`](https://github.com/tt-a1i/archify/blob/main/integrations/github-action/README.md):

- **Set `analysis-path` for source drift checks:** In `mode: auto` without `analysis-path`, a PR that only edits source files (and no tracked `*.architecture.json`) produces `drift-status=skipped` and exits `0` even when `fail-on-drift: 'true'`. Treat `skipped` separately from `clean` if this job is a required branch check.
- **Sticky comments need a token and permission:** `comment-pr: 'true'` alone performs a dry run (`commentTarget` returns `null`). Supply `github-token: ${{ github.token }}` together with `permissions: pull-requests: write`. Inline PR image previews inside the sticky comment also require hosting the generated SVGs and setting `preview-base-url`. When `language` is `ts`, `py`, `java`, or `kotlin`, `archify-action` runs directly inside GitHub Actions; for Go, Rust, or C/C++, run local `code-analysis prepare` instead.

<span id="tool-choice" class="section-anchor" aria-hidden="true"></span>

## draw.io vs Excalidraw vs Mermaid vs Archify for Claude Code

Developers frequently compare **draw.io MCP**, **Excalidraw MCP**, and **Mermaid** inside Claude Code. Each solves a different job — pick by the artifact reviewers actually need:

| Tool inside Claude Code | Best when you need | Strengths | Trade-offs |
| --- | --- | --- | --- |
| **draw.io MCP** | Pixel-exact manual diagram editing and `.drawio` XML maintenance | Full freehand GUI canvas, enterprise shape libraries, persistent manual layout | Verbose XML diffs; no built-in 8-language static code analysis or `archify-action` CI drift guard |
| **Excalidraw MCP** | Freehand collaborative whiteboard sketching | Live shared canvas feel, fast visual brainstorming with teammates and agents | Not designed for dense source-cited architecture maps or automated PR drift gates |
| **Mermaid** | Tiny inline Markdown snippets inside READMEs or PR bodies | Native inline rendering in GitHub/docs with zero artifact step | Overlapping edges on crowded retry loops; host-dependent Dagre/ELK rendering; static |
| **Archify `v3.5.0`** (`Apache-2.0`) | Source-cited interactive architecture maps, retry workflows & PR walkthroughs | 10 native types, arrow source provenance, 8-language local Code Analysis (incl. Kotlin), offline `Shift+E` Direct Edit, 8 SVG presets (4 hand-drawn), `.excalidraw` export, CLI `.pptx` decks, `archify-action` CI drift guard | Standalone HTML artifact (not inline Markdown); `.pptx` is CLI-only; not a live multiplayer whiteboard |

*Tip:* You can pair them cleanly — keep **Mermaid** for small 5-node README blocks, use **draw.io** or **Excalidraw** when humans own a manual whiteboard, and use **Archify** when Claude Code generates complex flows, codebase maps, or PR diffs that reviewers explore offline and verify against code.

<span id="troubleshooting" class="section-anchor" aria-hidden="true"></span>

## Troubleshooting & verification checklist

| Symptom / question | Verified check or fix |
| --- | --- |
| Skill not detected inside a specific repo | Check install scope: `--global` writes to `~/.claude/skills/` (Claude Code) or `~/.agents/skills/` (Codex CLI); project-only omits `--global`. Re-run `doctor` on the actual `<installed-path>`. |
| `archify-pr` missing after upgrading from an old install | Early community snippets installed only `archify`. Add both skills explicitly with `--skill archify --skill archify-pr` from `https://archify.si` (or inspect conflicts before overwriting unmanaged files). |
| Cannot find `.pptx` inside the browser Export menu | Expected behavior in `v3.5.0`: `.pptx` Story decks are **CLI-only** via `archify story pptx <story.json> <output.pptx>` (also accepts `<choreography.json>`, or `<native.html> <brief.json> <output.pptx>` / `<plan.json>`) plus the `archify_story_pptx` tool in [Archify MCP Server](mcp.html). Browser Export handles PNG, JPEG, WebP, SVG, WebM/MP4 Story video, and `.excalidraw`. |
| Workflow fails looking for `archify-pr-action` | That name does not exist. Point GitHub Actions to `integrations/github-action/action.yml` (`archify-action`). |
| Inline PR SVG previews don't render in CI comments | Set `preview-base-url` to the public HTTPS directory hosting the generated SVGs produced in `artifact-dir` (default `.archify-action`). |
| `archify-action` rejects Go / Rust / C++ | Expected boundary: CI Action currently bundles `ts`, `py`, `java`, and `kotlin`. Run `code-analysis prepare` locally with the language's toolchain installed. |

Next steps: read the [Mermaid alternative guide](mermaid-alternative.html) if you are migrating dense flowcharts, see [Offline Edit, `.excalidraw` & `.pptx` Export](offline-edit-excalidraw-pptx.html) for post-generation tuning and slides, configure CI checks in [PR Diff & CI Drift Guard](pr-diff-ci-drift.html), review air-gapped security guarantees in [Local & Offline Private Codebases](local-offline-private-codebase.html), check reproducible geometry numbers in [Benchmark](benchmark.html), inspect all 10 types in the [Scenario Guide](guide.html), or jump to [Start](start.html) to pick your agent's exact command.
