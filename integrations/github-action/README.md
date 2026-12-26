# archify-action

See what changed in a pull request, open a standalone **Before / Delta / After** diagram, and optionally block architectural drift. The composite action runs Archify's [compare CLI](../../archify/bin/archify.mjs), [SVG exporter](../../archify/renderers/shared/svg-export.mjs) and [Code Analysis](../../archify/modules/code-analysis/docs/USAGE.md) from the action revision. It needs Git, Bash and Node.js 20 or 22 on `PATH`. No npm install, browser, GitHub CLI or running server is needed.

## Five-minute setup

Pick a workflow below and save it in `.github/workflows/`. The examples use `@main` for the Archify revision. For production, pin the action to a reviewed full commit SHA containing this directory. To test a trusted checkout of Archify itself, use `uses: ./integrations/github-action`.

### 1. Compare a tracked Architecture diagram on each PR

Commit [Architecture JSON](../../archify/examples/checkout-platform.head.architecture.json) at `docs/architecture.json`. Keep component and connection IDs stable across commits. The action reads both snapshots directly from Git, including when checkout points at a synthetic PR merge commit.

```yaml
name: Architecture diff
on: pull_request
permissions:
  contents: read
  pull-requests: write
concurrency:
  group: architecture-diff-${{ github.event.pull_request.number }}
  cancel-in-progress: true

jobs:
  diagram:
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
          diagram-path: docs/architecture.json
          github-token: ${{ github.token }}
      - uses: actions/upload-artifact@v4
        if: always() && steps.archify.outputs.receipt-json != ''
        with:
          name: architecture-diff
          path: .archify-action/
          include-hidden-files: true
```

Download the artifact from the workflow run and open `delta.html` locally. The action generates lightweight Delta HTML with inline Before / Delta / After SVGs (no embedded `srcdoc` snapshot iframes). When GitHub Pull Request Artifacts are enabled on a same-repository pull request with diagram changes, the action also publishes the Delta HTML directly to the PR and links it from the sticky comment (see [Pull Request Artifacts](#pull-request-artifacts-public-preview)). The two SVGs show the **head** diagram. GitHub cannot render images inside a workflow ZIP. Without hosting, the comment includes a copyable image snippet and the names of the files. To render an inline preview, set `preview-base-url` to a public HTTPS directory serving those same files, for example `https://raw.githubusercontent.com/OWNER/REPO/BRANCH/docs`. Use a revision-specific URL to avoid stale cached images. The action never publishes images.

To discover changed `*.architecture.json` files, omit `diagram-path`. To compare two already generated workspace files, replace it with `base-diagram` and `head-diagram`. To check code as well as diagrams, set `analysis-path: src` in auto mode.

### 2. Gate source changes with Code Analysis

This workflow checks JS/TS under `src`. It runs the native analyzer on both commits with the same rules, so existing warnings alone do not block the PR. Optionally add `diagram-path: docs/architecture.json` to check new component dependencies against the head diagram. Map component IDs to module IDs or use component `sources` as described in [Code Analysis](../../archify/modules/code-analysis/docs/USAGE.md#review-architecture-drift-between-two-commits).

```yaml
name: Code Analysis drift guard
on: pull_request
permissions:
  contents: read
  pull-requests: write
concurrency:
  group: architecture-code-${{ github.event.pull_request.number }}
  cancel-in-progress: true

jobs:
  guard:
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
      - id: guard
        uses: tt-a1i/archify/integrations/github-action@main
        with:
          mode: code-analysis
          analysis-path: src
          language: ts
          fail-on-drift: 'true'
          comment-id: code-health
          github-token: ${{ github.token }}
      - uses: actions/upload-artifact@v4
        if: always() && steps.guard.outputs.receipt-json != ''
        with:
          name: architecture-guard
          path: .archify-action/
          include-hidden-files: true
```

Code Analysis uses the [offline pinned comparison](../../archify/modules/code-analysis/docs/USAGE.md#offline-review-of-two-local-commits). A changed source in the selected language triggers analysis of the whole selected directory so dependencies on unchanged files are visible. Use `.` to include cross-directory dependencies. For JS/TS, if either commit has a `tsconfig.json` or `jsconfig.json` above the selected directory, the action temporarily captures both full repository trees to resolve aliases. Source selection stays within the directory, but large repositories may require more disk space and memory. Temporary captured trees and workbench pages contain source text and stay outside the published report. The receipt records coverage, new findings, changed dependencies and head hotspots. Static observations cannot establish runtime impact.

### 3. Refresh the README images on merge to main

Add this once to your root `README.md`. The light image is the fallback.

```html
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/architecture-dark.svg">
  <img alt="System architecture" src="docs/architecture-light.svg">
</picture>
```

Only this workflow needs `contents: write`. It runs on the trusted branch, stages just the two images and skips an empty commit. Your branch rules must allow the workflow to write to `main`.

```yaml
name: Refresh README architecture
on:
  push:
    branches: [main]
    paths: [docs/architecture.json]
permissions:
  contents: write
concurrency:
  group: readme-architecture
  cancel-in-progress: true

jobs:
  refresh:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
        with:
          fetch-depth: 0
      - uses: actions/setup-node@v6
        with:
          node-version: 22
          package-manager-cache: false
      - id: diagram
        uses: tt-a1i/archify/integrations/github-action@main
        with:
          diagram-path: docs/architecture.json
          comment-pr: 'false'
      - name: Update the two referenced images
        if: steps.diagram.outputs.svg-light != '' && steps.diagram.outputs.svg-dark != ''
        env:
          LIGHT: ${{ steps.diagram.outputs.svg-light }}
          DARK: ${{ steps.diagram.outputs.svg-dark }}
        run: |
          cp --remove-destination "$LIGHT" docs/architecture-light.svg
          cp --remove-destination "$DARK" docs/architecture-dark.svg
          git add -- docs/architecture-light.svg docs/architecture-dark.svg
          if git diff --cached --quiet; then exit 0; fi
          git config user.name 'github-actions[bot]'
          git config user.email '41898282+github-actions[bot]@users.noreply.github.com'
          git commit -m "docs: refresh architecture images"
          git push origin HEAD:main
```

## Inputs

All paths are workspace-relative, with forward slashes. Use a complete [checkout](https://github.com/actions/checkout#fetch-all-history-for-all-tags-and-branches) for Git comparisons. The action never fetches missing commits.

| Input | Default | Meaning |
| --- | --- | --- |
| `mode` | `auto` | `auto` selects explicit files, a tracked path or changed `*.architecture.json` files, plus source checks when configured. `compare` requires a diagram selection. `code-analysis` checks code only. |
| `base-diagram`, `head-diagram` | unset | Pair of local JSON files, mutually exclusive with `diagram-path`. The pair alone needs no Git checkout. |
| `diagram-path` | unset | One Git path at both commits, including files named simply `architecture.json`. A single explicitly selected head diagram also enables JS/TS component drift during analysis. |
| `base-ref` | PR merge base, push `before` or head's parent | Explicit local branch, tag, SHA or ancestry such as `HEAD~2` selects the exact base. |
| `head-ref` | PR head, push `after` or `HEAD` | Local ref or commit. The checkout can be on another revision. |
| `analysis-path` | unset, or `.` for `code-analysis` | Source directory to watch, for example `src`. Use a separate job and `comment-id` for independent scopes. |
| `language` | `ts` | `ts` (JS/TS), `py`, `java` or `kotlin`. These parsers ship with Archify. |
| `preset` | `classic` | `classic`, `signal-flow`, `blueprint`, `editorial`, `sketch`, `pastel`, `playbook` or `notebook` for SVGs. |
| `theme` | `both` | `light`, `dark` or `both`. The GitHub PR pack's `<picture>` selects dark by `prefers-color-scheme` and falls back to light. |
| `preview-base-url` | unset | Public HTTPS directory for inline previews. Omit credentials, query and fragment. |
| `comment-pr` | `true` | Enable sticky comments for eligible PRs. Set to `false` for artifact-only runs. |
| `comment-id` | `architecture` | Stable per-job marker ID, 1–64 letters, digits, `_`, `.` or `-`, without `--`. |
| `publish-pr-artifacts` | `auto` | Publish lightweight zero-source Delta HTML to GitHub PR Artifacts: `auto`, `true` or `false`. |
| `fail-on-drift` | `false` | Set to `true` to fail after writing evidence when a drift condition below is observed. |
| `artifact-dir` | `.archify-action` | Dedicated empty directory or an unmodified prior report directory. The action checks file digests before replacing outputs or removing obsolete previews. |
| `github-token` | unset | Pass `${{ github.token }}` for a same-repository PR comment and PR Artifacts. Leave unset for dry runs. |

## Outputs and gate

| Output | Value |
| --- | --- |
| `summary-markdown` | Full Markdown body, also in `comment.md` and the GitHub step summary. |
| `artifact-html` | Path to the first three-state comparison, usually `.archify-action/delta.html`. |
| `svg-light`, `svg-dark` | Paths to the Camo-checked head previews, usually `architecture-light.svg` and `architecture-dark.svg` under the artifact directory. |
| `receipt-json` | Path to `receipt.json`, with Git pins, Archify version, diagram results, SVG digests and optional source analysis. |
| `has-changes` | `true` for a changed diagram, presentation or provenance, an added or removed diagram, or a selected source change. Formatting alone does not count. |
| `drift-status` | `clean`, `drift`, `skipped` (no relevant change to analyze), or `error` (engine validation or execution failed). |
| `pr-artifacts-published` | `true` if at least one lightweight Delta HTML was published to GitHub PR Artifacts, otherwise `false`. |
| `pr-artifact-urls` | JSON array of validated GitHub PR Artifact URLs published during the run. |

File outputs are workspace-relative and empty when unavailable. Discovery handles up to ten changed diagrams, including detected renames. Additional artifact names use numeric suffixes. For each pair, `diagrams[i].comparison` contains the real CLI receipt with `summary`, `changes`, `proofLevel`, validation totals and the HTML digest. Mixed classifications overlap. An added diagram gets SVGs and a removed diagram triggers drift. Neither has a two-sided HTML comparison.

The guard reports drift on component, connection or boundary removal, changed connection endpoints, lost revision evidence or incomplete validation. Source checks flag new or escalated warnings and errors, new undeclared component dependencies and incomplete comparisons, including inconclusive component dependencies. A move or reroute alone passes. Invalid inputs, missing Git objects, failed engine runs and failed sticky-comment API calls are operational errors even when the drift gate is advisory. Degradable PR Artifact failures log a warning and fail open. Inspect the step summary and receipt before retrying.

## Pull Request Artifacts (Public Preview)

With `publish-pr-artifacts: auto` (the default), the action publishes each changed, successfully exported zero-source `delta.html` directly to GitHub Pull Request Artifacts as `archify-delta` (with `-<n>` suffixes when multiple default-ID diagrams are published), or `archify-delta-id-<sanitized|custom>-<6hex>` for custom `comment-id` (with `-d<n>` suffixes for multiple diagrams). Unchanged diagrams, failed SVG exports, and runs without changes skip publishing so pull requests stay free of empty artifacts.

- **Account-level Public Preview and fail-open behavior:** Interactive PR Artifacts require the GitHub Pull Request Artifacts Feature Preview to be enabled at the account level. When the API responds with a degradable error (`403`, `404`, size-limit `422`, `429`, `5xx`, network error, or timeout), the action logs a warning and skips publishing without failing the workflow, altering `drift-status`, or blocking the sticky comment. Endpoint-wide `403`, `404`, and `429` responses stop the remaining batch immediately. Set `publish-pr-artifacts: 'false'` to disable publishing explicitly.
- **Same-repository fork protection:** Publishing reuses the exact same `pull_request` gate as sticky comments. Fork pull requests, Dependabot runs, missing tokens, `--dry-run`, and events such as `pull_request_target` are always skipped (read-only). Never switch to `pull_request_target` to bypass fork protections. The action never falls back to a local `gh` CLI token.
- **Zero-source boundary:** Only lightweight architecture Delta HTML files (`--no-embed-snapshots`, inline Before / Delta / After SVGs without `srcdoc` iframes) whose exact bytes match the compare receipt SHA-256 and byte length are eligible for PR Artifact upload. Source-bearing `code-analysis prepare` workbench HTML files are never uploaded or exposed.

## Permissions and local testing

Use `contents: read` for checkout. [Comment writes](https://docs.github.com/en/rest/issues/comments#create-an-issue-comment) also need `pull-requests: write`. The action uses `<!-- archify-action-report:<id> -->` on the first line and updates only a matching `github-actions[bot]` comment. Keep the per-PR concurrency group to serialize competing pushes. Skipped runs refresh an existing report without opening a new one. Local runs, missing tokens, forks, Dependabot and events other than `pull_request` skip posting. Use [GitHub's secure workflow guidance](https://docs.github.com/en/actions/reference/security/secure-use) when processing untrusted changes.

The adapter rejects traversal, workspace symlinks, remote brand captures and diagram inputs over 16 MiB. Use built-in brand marks. Treat diagram content and report metadata as repository data and limit artifact access accordingly. Pass Markdown to other steps via environment variables to avoid interpreting authored text as shell source.

Run this from the Archify checkout to try the fixtures offline. `--dry-run` skips posting or updating PR comments. It still writes `comment.md`, `receipt.json` and any generated HTML and SVG files to `--artifact-dir`.

```sh
node integrations/github-action/run.mjs --dry-run \
  --base-diagram archify/examples/checkout-platform.base.architecture.json \
  --head-diagram archify/examples/checkout-platform.head.architecture.json \
  --artifact-dir .archify-action
```

For another project, run the absolute path to `run.mjs` in that checkout with `--diagram-path docs/architecture.json --base-ref main --head-ref HEAD --dry-run`. Options follow the input names. Pass any token through the action input only. The CLI prints the change, drift and comment statuses and never submits a comment outside GitHub Actions.
