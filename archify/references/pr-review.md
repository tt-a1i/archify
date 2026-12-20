# PR review authoring

Use this reference for pull requests, merge requests, branch changes and `git diff`.
When asked to explain or visualize a change, **stop at the local pack** by default.
Report the changed code and its neighbours at the pinned revisions. Leave the
verdict to the reviewer. Remote preview and publication have separate scopes.

## 1. Read the real change

Preflight reads committed changes from the local checkout. Use local refs for
the intended head and target branch. Initialize the draft once for a new pack.

```sh
node bin/archify.mjs pr preflight --repo-root <repo> --base origin/<base> --head HEAD --init <pack-dir> --json
```

If `pr-pack.json` already exists, `--init` exits non-zero with
`pr-preflight/init-exists` and preserves the manifest. To resume, rerun
preflight without `--init` for a read-only check.

```sh
node bin/archify.mjs pr preflight --repo-root <repo> --base origin/<base> --head HEAD --json
```

Check the returned merge-base (`baseSha`), `headSha`, counts, `materiality`
and `policy`. Compare the pins with the draft, inspect
`git diff --find-renames <baseSha> <headSha>` and complete the title, summary
and views in the intended manifest.

On GitHub, use `policy.target` for attach’s `--target`. A standalone line
such as `[archify pr: ask, target=comment]` in the repository root’s `AGENTS.md`
or `CONTRIBUTING.md` sets the team preference. Each field resolves from
explicit `--mode` or `--target`, then personal rules, then repository rules,
then `ask` and `body`. Ignore examples in code blocks and HTML comments.

### Personal rule discovery

`--global-rules <path>` selects one personal file. Otherwise use the host
detected from process markers or selected by `ARCHIFY_AGENT=codex|claude|cursor|devin|gemini|antigravity`.
Home comes from `HOME`, then `USERPROFILE`, then the operating system.

| Host | Personal rules |
| --- | --- |
| Codex | `$CODEX_HOME/AGENTS.md` (default `~/.codex/AGENTS.md`) |
| Claude Code | `$CLAUDE_CONFIG_DIR/CLAUDE.md` (default `~/.claude/CLAUDE.md`) |
| Cursor | `~/.cursor/AGENTS.md` |
| Devin | `$XDG_CONFIG_HOME/devin/AGENTS.md` (default `~/.config/devin/AGENTS.md`) |
| Gemini CLI | `$GEMINI_CLI_HOME/.gemini/GEMINI.md` (default `~/.gemini/GEMINI.md`) |
| Antigravity | `~/.gemini/GEMINI.md` |

- A matching host rule wins. `GEMINI_CLI_HOME` only locates the Gemini rules
  file and never activates host detection on its own; `GEMINI_CLI` and
  `ANTIGRAVITY_AGENT` require truthy values (directory env vars never grant
  `proactive` consent). With no directive or no identified host,
  preflight checks other locations. `on-demand` wins, otherwise fallback
  rules resolve to `ask`. For the selected mode, keep one shared explicit
  target, use `body` with source `global-conflict` for conflicting targets,
  or inherit the repository target if none is specified.
- Fallback discovery never enables `proactive`. Only the selected host’s
  personal rule, an explicit personal path or an explicit user request
  (`--mode proactive`) can do that. Files inside the repository, including
  symlink targets, retain the repository's `ask` cap.
- Inspect the code before offering. Small schema and migration changes
  remain candidates even below 40 changed lines.

## 2. Slice by dependency (change stacks)

Order the views the way the change propagates, and draw only the layers the PR
actually touches:

1. **Storage shape** — `erd` when migrations, tables, columns, keys or indexes
   change. Mark a retyped column with `change: "modified"` and `previousType`.
2. **Boundaries and state** — `lifecycle` for state machines and transitions,
   `architecture` for new or retired services, stores, queues and their
   relationships, `workflow` for a changed decision path.
3. **Interaction and payloads** — use `sequence` for a changed call order or
   a new hop and `dataflow` for a changed transformation. A message or flow with
   `messages[].payload` or `flows[].payload` requires a stable, unique `id` on
   that same relationship (`payload/missing-id`). Use `summary`, `contentType`,
   `before`, `after` or `sample` inside the payload. The HTML Viewer compares
   before and after in the Semantic Passport. SVG exports omit payloads.

A one-table migration is one `erd` view. A new service with a new call is an
`architecture` view plus a `sequence` view. Do not pad a pack with a view whose
only content is `unchanged`.

## 3. Merged superset with one hop of context

Each view is a single diagram that contains both sides of the change:

- Author the union of before and after. Keep every element at its authored
  position; the renderer draws `change: "removed"` elements as ghosts in place
  and never re-layouts around them.
- Mark each element once with `change`: `added`, `modified`, `removed`. Leave
  `unchanged` for the neighbours that make the change readable — the direct
  caller, the store it writes, the state it leaves — and stop there (one hop).
  Omit `change` entirely on an ordinary diagram; the legend only appears when at
  least one element carries a change state.
- Set `emphasis: true` on the one or two elements the reviewer must find first.
  It thickens stroke and label weight; it is not a severity. Do not stack it on
  changed elements: the change colour, border and badge already lead the eye,
  so emphasise an unchanged element only when the review hinges on it.
- Once any element carries a change state, colour means change. Unchanged
  nodes and edges turn neutral, changed nodes take the change colour as border
  and tint, node-type swatches leave the legend (the node icons still name the
  type) and line-type swatches keep only their dash and weight. A security
  node or edge therefore loses its rose colour cue in a change-marked diagram:
  name the trust boundary in a label or a `security-group` boundary when it
  matters to the review. `removed` draws as a fine rose dotted line, distinct
  from the security dash.
- Keep the overview small enough to read at GitHub's column width. When one
  branch needs more than that, give it its own view with `"collapsed": true` so
  the Markdown folds it into `<details>`, and keep the overview's nodes to the
  change plus their one-hop neighbours. A diagram where every edge crosses
  another is not evidence; split it.
- `change` and `emphasis` work on architecture components, boundaries and
  connections, workflow lanes, groups, nodes and edges, sequence participants,
  segments and messages, dataflow nodes and flows, lifecycle states and
  transitions, ERD entities, attributes and relationships, Class types and
  relationships, tree nodes, timeline lanes and events, and waterfall spans.
  Class attributes and methods accept `change` and reject `emphasis`.
  Use `previousType` with `type` on retyped ERD or Class attributes.

## 4. Choose the route

| Situation | Route |
| --- | --- |
| Explain what a PR changes across one or several diagram types | Inline `change` marks on merged-superset candidates, then `archify pr build` for a pack with Markdown and SVGs for the selected platform. |
| Audit two complete architecture snapshots (base and head), including a count of every moved, added or removed component | `archify compare architecture <base.json> <head.json> --json` for its Before \| Delta \| After report. Author the snapshots as full architecture diagrams without `change` keys. |
| Both | Run `compare` for the audit numbers, cite the counts in the manifest `stats`, and draw the inline-change views for the reader. |

`compare` needs two full snapshots and only covers `architecture`; inline
marks need one candidate per view and cover ten diagram types. Neither route
emits a risk opinion.

## 5. Command loop

### Pack manifest

See `schemas/pr-pack.schema.json` and `examples/checkout-ledger.pr-pack.json`
with its three change-marked views.

- Required fields are `schema_version: 1`, `kind: "pr-pack"`, `title` and
  `views` (1–12 entries). Each view needs `id`, `title`, `type` and `input`
  (a JSON path relative to the manifest). Optional view fields include `caption`,
  `collapsed`, `storyOnly`, `theme` and `preset`.
- For `--repo-root` verification provide `baseRef` and `headRef` or both full
  SHAs (`baseSha` and `headSha`). When both pairs are present, they must agree.
- Optional pack fields include `summary`, `repository`, `platform`, `theme`,
  `preset`, `nodeBadges` (`"labeled"` or `"compact"`), a `story` walkthrough,
  a `changes[]` table with `changeTableLimit`, and objective `stats`.
- A view without `preset` inherits `preset` from the pack manifest
  (`classic` when unset), and `pr build` stamps that unified preset onto the
  built view snapshot's `meta.visual_preset`; set `preset` on a view only when
  that view must override the pack preset.

### Story walkthrough

- For complex or cross-layer PRs, author root-level `story` (`duration`, `stages`, optional
  `loop` defaulting to `true`, `nodeBadges` defaulting to `"labeled"` across
  both the story and static PR pack views including ERD/Class headers,
  `pair.shared`, `enter`/`connect`/`fade`/`focus`/`relabel`, `traces`, `metrics`,
  `detail`, and ordered `steps`) to compile a self-contained 960x560 animated
  walkthrough SVG as the hero PR visual with active-step countdown progress
  bars.
  - Omit `steps[].at` (after an optional opening beat) to auto-space captions
    evenly between timed steps or across `duration`.
  - Set `detail.mode: "diff"` (with `baseLines` + `lines` or `maxLines` hunk
    selection, plus optional `selections[].baseLines`) to render a genuine
    Git-verified `−` / `+` before-and-after diff excerpt between `baseSha` and
    `headSha` instead of a single-revision excerpt.
  - Standard 4-stage timing template (`duration: 24`, adjust as needed):
    - `0s – 4.5s`: Baseline `before` stage (highlight removed nodes/paths).
    - `4.0s – 13.5s`: Paired `after` transition (`pair.at: 4.0`, `enter` +
      `connect` at `4.8s–6.5s`, `traces` motion along new paths at `7.5s–12.5s`).
    - `13.2s – 18.5s`: Secondary contract/data view (`erd` / `sequence`).
    - `18.2s – 24.0s`: `code_focus` left-node + right `detail` (`mode: "diff"`)
      + before/after `metrics`.
  - Mark helper baseline or focus views `storyOnly: true` so they compose into
    the story without emitting standalone images, and keep deep reference views
    (`erd`, `workflow`, `sequence`, etc.) as `collapsed: true` so reviewers can
    expand static diagrams inside `<details>`.

### Local pack

Finalize each view at its selected quality (showcase in this example), then
validate the manifest and run one build for the requested platform.

```sh
node bin/archify.mjs finalize <type> <view.json> <view.html> --repo-root <repo> --quality showcase --json
# Optional standalone SVG export
node bin/archify.mjs export-svg <type> <view.json> <out/view> --repo-root <repo> --theme both --json

node bin/archify.mjs pr validate <pr-pack.json> --repo-root <repo> --json
# Choose one build
node bin/archify.mjs pr build <pr-pack.json> --out-dir <out> --repo-root <repo> --json
node bin/archify.mjs pr build <pr-pack.json> --out-dir <out> --repo-root <repo> --platform gitlab --json
```

`pr build` writes pinned `views/<id>.json`, offline `views/<id>.html` with source
links and payload diffs, SVGs, `pr-pack.md` with asset placeholders and
`pr-pack.receipt.json`. GitHub defaults to light and dark Camo-safe SVGs.
GitLab and generic builds use a single theme per view or story (`both`
selects light). A GitLab story plays as a CSS-animated SVG inside `<img>`.
Use `--no-html` to omit offline HTML or `--animate-flow` only for requested
finite Sequence or Dataflow animation.

Return local paths, view titles and objective findings. A local explanation is
complete here, even if the PR description is empty.

### Remote preview (read-only)

Only when remote reads are in scope, `pr attach --dry-run` reads the GitHub PR
with `gh pr view` or the GitLab MR, user and notes with `glab api`. It returns
a Markdown preview without uploads or remote writes. Previewing grants no
permission to publish.

For GitHub, `attach` checks limits locally (at most 50 files, each under 5 MiB).
It then runs `gh --version` (2.99.0 or newer), `gh auth status` and `gh pr view`
in order, stopping on the first failure.
Set `target` to the user's choice or `policy.target`. For GitLab use the full
HTTPS MR URL and an authenticated `glab` supporting `glab api --form`. For a
custom port, match `api_host` including the port and set `api_protocol` to `https`.

```sh
node bin/archify.mjs pr attach <pr-number-or-url> --manifest <out>/pr-pack.receipt.json --target "$target" --dry-run --json
node bin/archify.mjs pr attach <gitlab-mr-url> --manifest <out>/pr-pack.receipt.json --dry-run --json
```

### Authorized publication

`pr attach` without `--dry-run` writes to the forge. A target preference alone
does not authorize a write. Respect local-only instructions in every mode.

- `ask` (default) — publish on an explicit request or acceptance of an offer
  that includes attachment. Ask before writing if permission is unclear.
- `on-demand` — never offer. Publish only on an explicit request to attach.
- `proactive` — only the user's opt-in authorizes automatic attachment for
  material PRs. Repository rules alone cannot enable it.

If only the GitHub default applies and a written description exists, show the
dry run or confirm the body target before writing. GitLab supports only
`--target comment` (its default). Run only the authorized command.

```sh
node bin/archify.mjs pr attach <pr-number-or-url> --manifest <out>/pr-pack.receipt.json --target "$target" --json
# Force PR Artifacts attempt or disable them explicitly on GitHub:
node bin/archify.mjs pr attach <pr-number-or-url> --manifest <out>/pr-pack.receipt.json --target "$target" --pr-artifacts --json
node bin/archify.mjs pr attach <pr-number-or-url> --manifest <out>/pr-pack.receipt.json --target "$target" --no-pr-artifacts --json
node bin/archify.mjs pr attach <gitlab-mr-url> --manifest <out>/pr-pack.receipt.json --json
```

On GitHub, `pr attach` defaults to auto `--pr-artifacts` mode (disable with
`--no-pr-artifacts`, or pass `--pr-artifacts` explicitly). When built
`views/<id>.html` files exist with unique, verified `htmlIntegrity` digests
(regular non-symlink, non-hardlinked files inside `views/` bound to their own
structured view slot, with bytes, digest, and payload scope derived from the
same rendered HTML) and a GitHub token is resolved (`ARCHIFY_GITHUB_TOKEN`,
`GH_TOKEN`, `GITHUB_TOKEN`, or `ARCHIFY_GH`/`gh auth token`), it publishes
interactive HTML via GitHub PR Artifacts (`archify-walkthrough` for the logical
primary view and `archify-pr-<viewId>` for sub-views), keyed to the PR head SHA.
Stale (`--allow-stale`) and unpinned (missing `headSha`) builds skip PR
Artifacts to avoid misattributing an old or unpinned pack. When a non-primary
`collapsed: true` sub-view publishes successfully (or a story provides the
overview), its duplicate light/dark `user-attachments` SVGs are skipped and
replaced inside its validated structured view slot with a validated interactive
Artifact link (noting that account-level PR Artifacts Preview may need to be
enabled); if no story exists, the logical primary view always keeps its 0-click
`<picture>` entry. Missing tokens, batch timeouts, or degradable failures
(`403`/`404`/`429`/rate-limit/`5xx`/timeout/size limit) fail open to the
existing `user-attachments` path and short-circuit remaining views on
`403`/`404`/`429`, while non-degradable conflicts (such as HTTP `409` or
immutable Artifact type mismatch) emit a clear diagnostic and fall back without
breaking attachment. Before every final PR body or comment write (including
degraded fallback paths), `attach` re-reads the target and head revision to
abort on concurrent edits or newly created sticky comments without overwriting
human changes, skips rollback if the target changed concurrently, and lists
any already-published live Artifact URLs on failure (in both JSON and plain
text).

On refresh, `attach` reuses unchanged asset URLs from the selected block's
metadata (`v: 1`, untouched by PR Artifacts; GitHub updates the authenticated
caller's Artifact by `name` and associates it with `commit_oid`). GitHub uploads
remaining changed SVGs with `gh … --attach`, fills in `user-attachments` URLs
and PR diff links, then updates the marked `<!-- archify-pr-pack:start/end -->`
block in the body or sticky comment.
GitLab checks the MR head and any pinned merge base, uploads changed SVGs to
the target project, then rechecks revisions and notes before creating or
updating the signed-in user's Archify comment.

### Repair by diagnostic

- `pr-pack/invalid-source-anchor` — choose a changed file and check the one-based line against the pinned Git blob. Put `path` and `line` on a change row or story step for a head-side link. Use `baseLine` for a deletion and `basePath` on a renamed change row for its old path. Select a line visible in the PR diff. GitHub can fold unchanged context or large files even when the cited line exists. GitHub builds include links in the table and below the story; other platforms show the location as text.
- `pr-attach/head-sha-outdated` — compare the receipt with the current PR or MR
  head and rebuild at the intended commit. Use `--allow-stale` only when
  deliberately attaching an older pack.
- `pr-attach/base-sha-outdated` — rebuild against the GitLab MR's current merge
  base. Use `--allow-stale` only when deliberately attaching an older pack.
- `pr-attach/base-sha-unavailable` — wait for GitLab to prepare the current
  diff, or rebuild if the verified build receipt lacks `baseSha`.
- `pr-attach/gitlab-api-host` — make the `glab` API host, port, and protocol
  match the HTTPS MR URL before retrying.
- `repository-evidence/*` — the cited path or line is wrong at the pinned
  revision. A removed element is checked at `meta.repository.base_revision`
  (the merge-base), everything else at `revision`; `build` fills both from the
  verified SHAs when the candidate omits them. Fix the citation, never the
  mark.
- `pr-pack/base-sha-not-merge-base`, `pr-pack/head-sha-mismatch`,
  `pr-pack/view-revision-mismatch` — re-read step 1; the manifest or a view
  pins a different commit than the checkout.
- `pr-pack/unknown-change-view` — a `changes[].view` names a view id that the
  manifest does not declare.
- `pr-pack/risk-verdict` — the text contains `SAFE`, `LOW RISK`, `MERGEABLE`,
  `NO IMPACT` or `VERIFIED PR`. Remove it. Report counts, names and the
  diagrams; the reviewer owns the verdict.
- `pr-story/empty-diff`, `pr-story/invalid-detail` — `story.detail` in
  `mode: "diff"` found no `+/−` lines in the selected range, or an excerpt /
  selection omitted required `lines`/`baseLines`. Cite changed lines between
  `baseSha` and `headSha` or omit `baseLines`/`lines` to slice the hunk.
- `pr-attach/*` — inspect the diagnostic and remote target before retrying.
  After a failed GitHub write, `attach` attempts to restore the original body
  or delete an identified temporary comment. Check the reported `rollback`
  result. Recovery can fail. GitLab uploads may remain in project storage
  after a failed attempt.
- A change legend that does not appear in the exported SVG means the authored
  canvas is too small for it: widen the diagram's authored size rather than
  hiding the legend.

## 6. Wrap up

Report local paths for a build or the preview for a dry run. Only after a
successful publication include the target and returned asset URLs. Give
view titles and objective counts. Leave severity and mergeability to the
reviewer and report visual quality only if you inspected it.
