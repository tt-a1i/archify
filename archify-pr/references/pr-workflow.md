# PR workflow

Use the companion wrapper below for all Archify commands. It delegates to the core Skill.
When asked to explain or visualize a change, **stop at the local pack** by default.
Report the changed code and its neighbours at the pinned revisions. Leave the
verdict to the reviewer. Remote preview and publication have separate scopes.

## 1. Read the real change

Preflight reads committed changes from the local checkout. Use local refs for
the intended head and target branch. Initialize the draft once for a new pack.

```sh
node <archify-pr-root>/bin/archify-pr.mjs pr preflight --repo-root <repo> --base origin/<base> --head HEAD --init <pack-dir> --json
```

If `pr-pack.json` already exists, `--init` exits non-zero with
`pr-preflight/init-exists` and preserves the manifest. To resume, rerun
preflight without `--init` for a read-only check.

```sh
node <archify-pr-root>/bin/archify-pr.mjs pr preflight --repo-root <repo> --base origin/<base> --head HEAD --json
```

Check the returned merge-base (`baseSha`), `headSha`, counts, `materiality`
and `policy`. Compare the pins with the draft, inspect
`git diff --find-renames <baseSha> <headSha>` and complete the title, summary
and views in the intended manifest.

On GitHub, use `policy.target` as the value of attach’s `--target`. A standalone rule such as `[archify pr: ask, target=comment]` in the repository root’s `AGENTS.md` or `CONTRIBUTING.md` sets the team preference. Preflight gives priority to explicit `--mode` and `--target`, then personal rules, then repository rules, then `ask` and `body`. Only a personal rule or explicit request can enable proactive attachment.

### Personal rule discovery

Explicit `--global-rules <path>` selects one personal file. Otherwise preflight checks the current host’s file: Codex `$CODEX_HOME/AGENTS.md` (default `~/.codex/AGENTS.md`), Claude Code `$CLAUDE_CONFIG_DIR/CLAUDE.md` (default `~/.claude/CLAUDE.md`), Cursor `~/.cursor/AGENTS.md`, or Devin `$XDG_CONFIG_HOME/devin/AGENTS.md` (default `~/.config/devin/AGENTS.md`). Home comes from `HOME`, then `USERPROFILE`, then the operating system. These are discovery locations; use the explicit path for other rule storage.

Host detection uses Codex, Claude Code, Cursor or Devin process markers; `ARCHIFY_AGENT=codex|claude|cursor|devin` selects the host explicitly. A matching host rule wins over other agents’ preferences. If its file has no directive, or no host is identified, preflight checks the other locations and gives `on-demand` priority. Other fallback rules resolve to `ask`. Among rules for the resulting mode (`on-demand` when present, otherwise `ask`), one shared explicit target is retained; different explicit targets use `body` with source `global-conflict`. Rules without a target inherit the repository target when none of the selected rules specifies one. Fallback discovery never enables `proactive`. Only the selected host’s personal rule, an explicit personal path, or `--mode proactive` can do that. Files inside the repository, including symlink targets, retain the repository’s `ask` cap.

Rules must be standalone lines outside Markdown code examples and HTML comments. Each CLI policy field overrides its corresponding personal or repository field. Small schema and migration changes remain materiality candidates even when fewer than 40 lines change; inspect the code before offering.

## 2. Slice by dependency

Order the views the way the change propagates, and draw only the layers the PR actually touches:

1. **Storage shape** — `erd` when migrations, tables, columns, keys or indexes change. Mark a retyped column with `change: "modified"` and `previousType`.
2. **Boundaries and state** — `lifecycle` for state machines and transitions, `architecture` for new or retired services, stores, queues and their relationships, `workflow` for a changed decision path.
3. **Interaction and payloads** — use `sequence` for a changed call order or
   a new hop and `dataflow` for a changed transformation. A message or flow with
   `messages[].payload` or `flows[].payload` requires a stable, unique `id` on
   that same relationship (`payload/missing-id`). Use `summary`, `contentType`,
   `before`, `after` or `sample` inside the payload. The HTML Viewer compares
   before and after in the Semantic Passport. SVG exports omit payloads.

A one-table migration is one `erd` view. A new service with a new call is an `architecture` view plus a `sequence` view. Do not pad a pack with a view whose only content is `unchanged`.

## 3. Merged superset with one hop of context

Each view is a single diagram that contains both sides of the change:

- Author the union of before and after. Keep every element at its authored position; the renderer draws `change: "removed"` elements as ghosts in place and never re-layouts around them.
- Mark each element once with `change`: `added`, `modified`, `removed`. Leave `unchanged` for the neighbours that make the change readable — the direct caller, the store it writes, the state it leaves — and stop there (one hop). Omit `change` entirely on an ordinary diagram; the legend only appears when at least one element carries a change state.
- Set `emphasis: true` on the one or two elements the reviewer must find first. It thickens stroke and label weight; it is not a severity. Do not stack it on changed elements: the change colour, border and badge already lead the eye.
- Once any element carries a change state, colour means change: unchanged nodes and edges turn neutral, node-type swatches leave the legend (icons still name the type) and line-type swatches keep only their dash and weight. Security nodes and edges lose their rose colour cue, so name a trust boundary in a label or a `security-group` boundary when the review depends on it. `removed` draws as a fine rose dotted line, distinct from the security dash.
- Keep the overview small enough to read at GitHub's column width. When one branch needs more than that, give it its own view with `"collapsed": true` so the Markdown folds it into `<details>`.
- `change` and `emphasis` work on architecture components, boundaries and
  connections, workflow lanes, groups, nodes and edges, sequence participants,
  segments and messages, dataflow nodes and flows, lifecycle states and
  transitions, ERD entities, attributes and relationships, Class types and
  relationships, tree nodes, timeline lanes and events, and waterfall spans.
  Class attributes and methods accept `change` and reject `emphasis`.
  Use `previousType` with `type` on retyped ERD or Class attributes.

## 4. Manifest and pack

See `<archify-root>/schemas/pr-pack.schema.json` and the worked example
`<archify-root>/examples/checkout-ledger.pr-pack.json`.

- Required fields are `schema_version: 1`, `kind: "pr-pack"`, `title` and
  `views` (1–12 entries). Each view needs `id`, `title`, `type` and `input`
  (a JSON path relative to the manifest). Optional view fields include `caption`,
  `collapsed`, `storyOnly`, `theme` and `preset`.
- For `--repo-root` verification provide `baseRef` and `headRef` or both full
  SHAs (`baseSha` and `headSha`). When both pairs are present, they must agree.
- Optional pack fields include `summary`, `repository`, `platform`, `theme`,
  `preset`, `nodeBadges` (`"labeled"` or `"compact"`), a `story` walkthrough,
  a `changes[]` table with `changeTableLimit`, and objective `stats`.

A view without `preset` inherits the pack preset (`classic` when unset). Set it on a view only when that view must override the pack preset.

## 5. Story walkthrough

For complex or cross-layer PRs, author root-level `story` in `pr-pack.json` to compile a self-contained 960x560 animated walkthrough SVG with active-step countdown progress bars as the hero visual:

- `duration`, `stages`, optional `loop` (defaults to `true`), `nodeBadges` (defaults to `"labeled"`), `pair.shared`, `enter`/`connect`/`fade`/`focus`/`relabel`, `traces`, `metrics`, `detail`, and ordered `steps`.
- Omit `steps[].at` (after an optional opening beat) to auto-space captions evenly.
- Set `detail.mode: "diff"` with `baseLines` + `lines` or `maxLines`, plus optional `selections[].baseLines`, to render a Git-verified `−` / `+` excerpt between `baseSha` and `headSha`.
- Standard 4-stage template (`duration: 24`, adjust as needed):
  - `0s – 4.5s`: baseline `before` stage; highlight removed nodes and paths.
  - `4.0s – 13.5s`: paired `after` transition (`pair.at: 4.0`; `enter` + `connect` at `4.8s–6.5s`; `traces` at `7.5s–12.5s`).
  - `13.2s – 18.5s`: secondary contract or data view (`erd` / `sequence`).
  - `18.2s – 24.0s`: `code_focus` plus right-side `detail` (`mode: "diff"`) and before/after `metrics`.
- Mark helper or focus views `storyOnly: true` so they compose into the story without standalone images, and keep deep reference views (`erd`, `workflow`, `sequence`, …) `collapsed: true` so reviewers can expand them inside `<details>`.

## 6. Command loop

### Local pack

Finalize each view at its selected quality (showcase in this example), then
validate the manifest and run one build for the requested platform.

```sh
node <archify-pr-root>/bin/archify-pr.mjs finalize <type> <view.json> <view.html> --repo-root <repo> --quality showcase --json
# Optional standalone SVG export
node <archify-pr-root>/bin/archify-pr.mjs export-svg <type> <view.json> <out/view> --repo-root <repo> --theme both --json

node <archify-pr-root>/bin/archify-pr.mjs pr validate <pr-pack.json> --repo-root <repo> --json
# Choose one build
node <archify-pr-root>/bin/archify-pr.mjs pr build <pr-pack.json> --out-dir <out> --repo-root <repo> --json
node <archify-pr-root>/bin/archify-pr.mjs pr build <pr-pack.json> --out-dir <out> --repo-root <repo> --platform gitlab --json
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
node <archify-pr-root>/bin/archify-pr.mjs pr attach <pr-number-or-url> --manifest <out>/pr-pack.receipt.json --target "$target" --dry-run --json
node <archify-pr-root>/bin/archify-pr.mjs pr attach <gitlab-mr-url> --manifest <out>/pr-pack.receipt.json --dry-run --json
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
node <archify-pr-root>/bin/archify-pr.mjs pr attach <pr-number-or-url> --manifest <out>/pr-pack.receipt.json --target "$target" --json
node <archify-pr-root>/bin/archify-pr.mjs pr attach <gitlab-mr-url> --manifest <out>/pr-pack.receipt.json --json
```

On refresh, `attach` reuses unchanged asset URLs from the selected block's
metadata. GitHub uploads changed SVGs with `gh … --attach`, fills in
`user-attachments` URLs and PR diff links, then updates the marked
`<!-- archify-pr-pack:start/end -->` block in the body or sticky comment.
GitLab checks the MR head and any pinned merge base, uploads changed SVGs to
the target project, then rechecks revisions and notes before creating or
updating the signed-in user's Archify comment.

## 7. Repair by diagnostic

Rerun the same command after fixing the cause:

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
- `repository-evidence/*` — check removed elements at `meta.repository.base_revision`
  (the merge-base) and everything else at `revision`. The build fills omitted
  revisions from the verified SHAs. Fix the citation, keeping the change mark.
- `pr-pack/base-sha-not-merge-base`, `pr-pack/head-sha-mismatch`, `pr-pack/view-revision-mismatch` — re-read step 1; the manifest or a view pins a different commit.
- `pr-pack/unknown-change-view` — a `changes[].view` names an undeclared view id.
- `pr-pack/risk-verdict` — the text contains `SAFE`, `LOW RISK`, `MERGEABLE`, `NO IMPACT` or `VERIFIED PR`. Remove it.
- `pr-story/empty-diff`, `pr-story/invalid-detail` — `detail` found no `+/−` lines or an excerpt omitted required `lines`/`baseLines`.
- `pr-attach/*` — inspect the diagnostic and remote target before retrying.
  After a failed GitHub write, `attach` attempts to restore the original body
  or delete an identified temporary comment. Check the reported `rollback`
  result. Recovery can fail. GitLab uploads may remain in project storage
  after a failed attempt.
- A change legend missing from the exported SVG means the authored canvas is too small: widen it rather than hiding the legend.
- `archify-pr/core-skill-missing` — the core `archify` Skill is unavailable or `ARCHIFY_BIN` is wrong. Report the suggested install command; never install or update the core Skill unless the user explicitly asks.

## 8. Wrap up

Report local paths for a build or the preview for a dry run. Only after a
successful publication include the target and returned asset URLs. Give
view titles and objective counts. Leave severity and mergeability to the
reviewer and report visual quality only if you inspected it.
