# Automated PR Diff Diagrams & CI Architecture Drift Guard (`archify-action`)

**Short answer — how do you automatically turn GitHub PR diffs into architecture diagrams and drift checks in CI?** Use the official **`archify-action`** shipped inside **`tt-a1i/archify`** at `integrations/github-action/action.yml` (`Apache-2.0`). It runs directly from Git, Bash, and Node.js 20/22 — with no npm install, browser, GitHub CLI, or cloud server — extracting dependencies straight from source code (`ts`, `py`, `java`, `kotlin`) and comparing tracked `*.architecture.json` files when present. For **GitLab MRs**, use the companion `archify-pr` Skill (`pr build --platform gitlab` + `pr attach`) to generate animated Story SVGs.

*Entity clarity:* There is **no** official repository named `archify-pr-action` (third-party `arvindand/archify-pr-action` is unrelated to official `tt-a1i/archify`). Official CI drift checks live at [`integrations/github-action/action.yml`](https://github.com/tt-a1i/archify/blob/main/integrations/github-action/action.yml) and run **`code-analysis`** directly from source code — you do **not** have to maintain architecture JSON manually just to catch dependency drift.

<span id="verdict" class="section-anchor" aria-hidden="true"></span>

## How the two official PR/MR paths work together

- **Automated CI (`archify-action` on GitHub Actions):** Runs deterministically on every `pull_request` using `mode: code-analysis`, `compare`, or `auto`. Source-only `code-analysis` produces an advisory `comment.md` + `receipt.json` (no visual diagram without tracked JSON). When a tracked `*.architecture.json` file changes in the PR (or you pass explicit `diagram-path` / `base-diagram` / `head-diagram` inputs), `compare` and `auto` also generate standalone `delta.html` (`Before / Delta / After`) and Camo-checked light/dark head SVGs, with an optional `fail-on-drift` gate.
- **Interactive walkthrough (`archify-pr` Skill for GitHub & GitLab):** Installed alongside core `archify` from `https://archify.si` (`npx -y skills@latest add https://archify.si --skill archify --skill archify-pr --agent <agent> --global --copy --yes`). Marks `added`, `modified`, and `removed` components across a three-dot diff with one hop of context. Never emits `SAFE`, `LOW RISK`, or `MERGEABLE` verdicts.

For a real four-tool side-by-side review of one pinned pull request (`tt-a1i/pr-lens-demo#5`), read the [Git architecture review case](cases/git-architecture-review.html).

<span id="github-action" class="section-anchor" aria-hidden="true"></span>

## Three honest `archify-action` quick starts

Choose the configuration matching what your repository already tracks (save to `.github/workflows/architecture-drift.yml`, and pin `@main` to a reviewed full commit SHA in production). Source-only runs do **not** generate visual `delta.html` or SVGs unless a tracked `*.architecture.json` pair exists.

### 1. Source-only drift analysis (lowest friction, advisory)

Use this when you do **not** track any `*.architecture.json` file yet. It extracts dependency and complexity changes directly from source code and posts `comment.md` + `receipt.json` only (**no visual diagram is produced**):

```yaml
name: Source architecture drift (advisory)
on: pull_request

permissions:
  contents: read
  pull-requests: write

jobs:
  archify:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
        with:
          fetch-depth: 0
          persist-credentials: false
      - uses: actions/setup-node@v6
        with:
          node-version: 22
          package-manager-cache: false
      - id: archify
        uses: tt-a1i/archify/integrations/github-action@main
        with:
          mode: code-analysis
          analysis-path: .
          language: ts            # bundled: ts, py, java, or kotlin
          fail-on-drift: 'false'  # advisory first; set 'true' when ready
          comment-pr: 'true'
          comment-id: architecture-source
          github-token: ${{ github.token }}
      - uses: actions/upload-artifact@v4
        if: always() && steps.archify.outputs.receipt-json != ''
        with:
          name: architecture-source-report
          path: .archify-action/
          include-hidden-files: true
```

### 2. Architecture comparison (visual `delta.html` + light/dark SVGs)

Use this when your repository already commits a tracked architecture diagram (e.g. `docs/architecture.architecture.json`). Do **not** set `analysis-path` in `mode: compare`:

```yaml
name: Architecture comparison (visual delta + SVGs)
on: pull_request

permissions:
  contents: read
  pull-requests: write

jobs:
  archify:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
        with:
          fetch-depth: 0
          persist-credentials: false
      - uses: actions/setup-node@v6
        with:
          node-version: 22
          package-manager-cache: false
      - id: archify
        uses: tt-a1i/archify/integrations/github-action@main
        with:
          mode: compare
          diagram-path: docs/architecture.architecture.json
          preset: classic         # any of the 8 SVG presets
          theme: both             # light, dark, or both
          fail-on-drift: 'false'  # optional strict gate
          comment-pr: 'true'
          comment-id: architecture-diagram
          github-token: ${{ github.token }}
          # preview-base-url: https://your-hosted-previews.example/archify/
      - uses: actions/upload-artifact@v4
        if: always() && steps.archify.outputs.receipt-json != ''
        with:
          name: architecture-compare
          path: .archify-action/
          include-hidden-files: true
```

Outputs `delta.html` (`Before / Delta / After`), Camo-checked light/dark head SVGs, `comment.md`, and `receipt.json` when both base and head snapshots exist. If the PR adds the diagram (no base snapshot), it produces SVGs without `delta.html`; if the PR removes it (no head snapshot), it produces neither.

### 3. Combined verification (source analysis + tracked JSON, optional strict gate)

Run both checks together in `mode: auto`. Source drift produces `comment.md` + `receipt.json`; tracked `*.architecture.json` changes additionally produce `delta.html` and light/dark SVGs:

```yaml
name: Architecture diff & drift guard
on: pull_request

permissions:
  contents: read
  pull-requests: write    # required to create/update the sticky PR comment

concurrency:
  group: architecture-diff-${{ github.event.pull_request.number }}
  cancel-in-progress: true

jobs:
  archify:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
        with:
          fetch-depth: 0          # required so base and head commits exist locally
          persist-credentials: false
      - uses: actions/setup-node@v6
        with:
          node-version: 22
          package-manager-cache: false
      - id: archify
        uses: tt-a1i/archify/integrations/github-action@main
        with:
          mode: auto              # auto, compare, or code-analysis
          analysis-path: .        # REQUIRED for source checks in mode: auto (remove this line if using mode: compare)
          diagram-path: docs/architecture.architecture.json # omit to auto-discover changed *.architecture.json files
          language: ts            # bundled: ts, py, java, or kotlin
          preset: classic         # any of the 8 SVG presets
          theme: both             # light, dark, or both
          fail-on-drift: 'true'   # optional: fail on regressions, new warnings/errors, or undeclared deps
          comment-pr: 'true'      # sticky comment keyed by comment-id
          comment-id: architecture
          github-token: ${{ github.token }} # omit for a dry run (no comment posted)
          # preview-base-url: https://your-hosted-previews.example/archify/
      - uses: actions/upload-artifact@v4
        if: always() && steps.archify.outputs.receipt-json != ''
        with:
          name: architecture-diff
          path: .archify-action/
          include-hidden-files: true
```

### Three contract details that prevent silent surprises

1. **Always set `analysis-path: .` (or `src`) in `mode: auto`, and remove it for `mode: compare`:** If you omit `analysis-path` in `mode: auto` and a PR only edits source files (no tracked `*.architecture.json`), the action emits **`drift-status=skipped`** and exits **`0`** even when `fail-on-drift: 'true'`. Conversely, if you switch to `mode: compare`, remove `analysis-path` — combining `mode: compare` with `analysis-path` fails immediately with `Use auto mode to combine compare with analysis-path.` To fail on source drift without maintaining a JSON diagram, keep `analysis-path: .` in `mode: auto` or use `mode: code-analysis` (where `analysis-path` defaults to `.`).
2. **Sticky PR comments require BOTH `github-token` and `pull-requests: write`:** Leaving `comment-pr: 'true'` without `github-token: ${{ github.token }}` runs in **dry-run mode** and posts no comment. Add `permissions: contents: read` and `pull-requests: write` so `github-actions[bot]` can update its `<!-- archify-action-report:<id> -->` comment safely.
3. **Inline PR image previews require `preview-base-url`:** GitHub cannot render images stored inside workflow ZIP artifacts. To display inline SVGs inside the sticky comment, host the generated SVGs from `artifact-dir` (default `.archify-action`) over public HTTPS and pass that directory URL to `preview-base-url` (without credentials, query, or fragment). The action never uploads images to any external service on its own.

<span id="language-matrix" class="section-anchor" aria-hidden="true"></span>

## Exact language coverage: `archify-action` vs local CLI

| Environment | Supported languages | Prerequisites & notes |
| --- | --- | --- |
| **`archify-action` (CI)** | `ts` (JS/TS), `py`, `java`, `kotlin` | Bundled directly in the action; zero extra compilers, JDK, or `kotlinc` needed. |
| **Local CLI (`archify code-analysis prepare`)** | `ts`, `py`, `java`, `kotlin`, `go`, `rust`, `c`, `cpp` | `ts`/`py`/`java`/`kotlin` run with Node only; `go`, `rust`, `c`, `cpp` require each language's local toolchain. |

### What triggers `drift-status=drift` vs `clean`

- **Triggers `drift`:** removed components, connections, or boundaries; changed connection endpoints; lost revision evidence; incomplete validation; new or escalated static analysis warnings/errors; new undeclared component dependencies (when paired with `diagram-path` on JS/TS).
- **Passes `clean`:** pure layout moves or route reroutes, formatting-only edits, and unchanged pre-existing warnings (both commits run with identical rules).
- **Test offline before committing:** Run the bundled adapter dry-run locally with `node integrations/github-action/run.mjs --dry-run --base-diagram ... --head-diagram ...`.

<span id="gitlab-mr" class="section-anchor" aria-hidden="true"></span>

## GitLab MR animated Story SVGs (`archify-pr`)

For GitLab merge requests, build the PR pack with **`--platform gitlab`** so `archify-pr` generates one animated **Story SVG** in your chosen theme, then preview with `--dry-run` before attaching:

```bash
# Build animated Story SVG pack for GitLab MR
node <archify-pr-root>/bin/archify-pr.mjs pr build <pr-pack.json> \
  --out-dir <out> --repo-root <repo> --platform gitlab --json

# Safe dry-run preview before posting to the MR
node <archify-pr-root>/bin/archify-pr.mjs pr attach <gitlab-mr-url> \
  --manifest <out>/pr-pack.receipt.json --dry-run --json
```

Remove `--dry-run` only after reviewing the target MR block or comment preview. For GitHub PRs via the agent skill, omit `--platform gitlab` to generate dual light/dark SVGs.

<span id="comparison" class="section-anchor" aria-hidden="true"></span>

## PR architecture & CI drift tools compared

| Tool | Source-only drift (no manual JSON) | GitHub PR output | GitLab MR support | Offline HTML delta | Relationship to Archify |
| --- | --- | --- | --- | --- | --- |
| **`archify-action` + `archify-pr` (`tt-a1i/archify`)** | Yes — `ts`, `py`, `java`, `kotlin` in CI (8 langs locally) | Sticky comment + `receipt.json`; `delta.html` & SVGs when a tracked JSON changes or `diagram-path` is set (`preview-base-url`) | Yes — `pr build --platform gitlab` animated Story SVG | Yes — `delta.html` (`Before / Delta / After`, when both base & head snapshots exist) | **Official (`Apache-2.0`)** |
| **`arvindand/archify-pr-action`** | Separate third-party repo | Third-party GitHub Action | N/A | N/A | **Not official Archify** |
| **PR Lens / ArchiLens** | Automated PR analysis | PR summary / visuals | Varies by tool | Tool-specific | Independent tools |
| **Eraserbot (Eraser.io)** | Cloud SaaS PR bot | Hosted comments & links | Check hosted integrations | Cloud-hosted only | Proprietary SaaS |
| **Structurizr PR Action** | Requires maintained DSL model | Rendered C4 images | Manual CI scripting | Static images | DSL-first workflow |

<span id="troubleshooting" class="section-anchor" aria-hidden="true"></span>

## Quick CI troubleshooting checklist

| Symptom | Fix |
| --- | --- |
| `drift-status=skipped` on a source-only PR | Add `analysis-path: .` (or `src`) in `mode: auto`, or use `mode: code-analysis`. |
| Sticky comment never appears | Verify both `github-token: ${{ github.token }}` and `permissions: pull-requests: write` are set (and event is same-repo `pull_request`). |
| No inline SVG image inside PR comment | Host `.archify-action/*.svg` at a public HTTPS URL and pass `preview-base-url`. |
| Action fails on `go`, `rust`, `c`, or `cpp` | `archify-action` bundles `ts`, `py`, `java`, `kotlin` only; run `code-analysis prepare` locally with the language toolchain. |
| Workflow references `archify-pr-action` | Switch to `tt-a1i/archify/integrations/github-action@main` (no official `archify-pr-action` exists). |

Continue to the [Git architecture review case (`pr-lens-demo#5`)](cases/git-architecture-review.html), explore agent workflows in [Claude Code, Codex & Cursor Playbooks](claude-code-codex-diagrams.html), or check privacy boundaries in [Local & Offline Private Codebases](local-offline-private-codebase.html).
