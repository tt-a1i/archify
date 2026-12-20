---
name: archify-pr
description: "Explain git branch changes, diffs, GitHub pull requests and GitLab merge requests with architecture, workflow, sequence, ERD or lifecycle diagrams. Offer optional diagrams for material architecture, flow, schema or async-state changes. Build local packs by default. Publish stories or static diagrams only with authorization. Requires the core archify Skill."
license: Apache-2.0
metadata:
  version: "3.4"
  author: tt-a1i
---

# Archify PR

> **Prerequisite:** This Skill requires the core `archify` Skill (`archify/bin/archify.mjs`). Install both together for your target agent with `npx -y skills@latest add https://archify.si --skill archify --skill archify-pr --agent <agent> --global --copy --yes` (omit `--global` for a project-only install; on native Windows, install Devin without `--global`).

Turn a branch change or pull request into diagrams that show what changed, where it propagates, and with what neighbours. Read the code as the authority; report evidence, never a risk verdict.

Every command goes through this Skill's wrapper, `bin/archify-pr.mjs`:

```bash
node <archify-pr-root>/bin/archify-pr.mjs pr validate <manifest.json> --repo-root <repo> --json
```

The wrapper forwards Archify commands unchanged to the installed core `archify/bin/archify.mjs`. Its own `--review-guide` option locates that core’s PR guide. It never downloads or installs anything.

## Route the request

### Explicit PR visualization

When the user asks to explain or visualize a PR, MR, branch change or `git diff`, read [PR workflow](references/pr-workflow.md), pin the three-dot range from `git merge-base` and build the local pack directly. Stop there by default. An explanation request alone authorizes neither a remote preview nor a write. For a specific `archify pr` command, run only the requested step.

### Ordinary PR preparation

When the user only asks to create or summarize a PR:

1. Run `node <archify-pr-root>/bin/archify-pr.mjs pr preflight --repo-root <repo> --json`. Pass the PR base with `--base <ref>` when it differs from the repository default.
2. Read `policy` and `materiality` from the result.
3. Follow the mode:
   - `on-demand`: stay silent and complete the text-only PR flow.
   - `ask`: make the optional offer only when the filter recommends it.
   - `proactive` (opt-in only): attach a diagram to a material PR within the user's authorization.

## Interaction modes

- `ask` (default, no rules line needed): offer diagrams for material changes only. Publish only if the user requests attachment or accepts an offer that clearly includes it.
- `on-demand`: never offer. Publish only on an explicit request to attach. Rule line `[archify pr: on-demand]`.
- `proactive`: a user opt-in authorizes attachment for material PRs without another prompt. Respect any narrower instruction, including local-only work. Rule line `[archify pr: proactive]`.

A rule may select an attach target, for example `[archify pr: ask, target=comment]`.
Explicit `--mode` or `--target` wins, followed by personal rules and then the
repository root's `AGENTS.md` or `CONTRIBUTING.md`. Defaults are `ask` and `body`.
Repository `proactive` rules resolve to `ask`. For Codex, Claude Code, Cursor,
Devin, Gemini CLI and Antigravity discovery see **Personal rule discovery** via the
[PR workflow](references/pr-workflow.md). Use `--global-rules <path>` for an
explicit personal file.

Only when the user asks to change personal modes, write or replace one rule
line in the current agent's global rules file (such as `~/.codex/AGENTS.md`,
`~/.claude/CLAUDE.md` or `~/.config/devin/AGENTS.md`) and name it.
Deleting the line restores repository or default policy.
Never switch to `proactive` unasked.

## Materiality filter

If `materiality.shouldOffer` is false, finish the ordinary PR flow silently. For a candidate, inspect the changed code before offering. Stay silent when the change is any of:

- docs, Markdown, comments or copy only;
- lockfiles, version or dependency manifests, or simple configuration values;
- formatting, lint fixes, or file renames without a logic change;
- tests only, with no production architecture, interface or state change;
- a small single-point edit: one or two files clearly under about 40 changed lines, with no cross-module chain, API contract, state machine or migration change. Schema and migration changes remain candidates even below this threshold.

Offer a diagram only when at least one is true:

- a cross-module or cross-service topology or responsibility change spanning two or more layers or three or more core modules;
- an async queue, scheduled job, retry, idempotency or state-machine transition change;
- a database schema, foreign-key or index migration, or an added, removed or changed public API contract.

When unsure, stay silent. A missed offer costs less than an unwanted interruption.

## The offer

Use the user's current language and at most three short lines:

1. Name the part of this diff that is hard to read, concretely.
2. State the concrete value: one static overview image in the PR body/comment plus interactive views published as GitHub PR Artifacts when available (automatically falling back to `user-attachments` if Preview is off, or static diagrams in a GitLab MR comment).
3. Say it is optional. If the user declines or ignores it, finish the text-only PR and do not ask again.

## Build, preview and publish

Read the core guide via the [PR workflow](references/pr-workflow.md) before building, previewing or publishing. Keep these scopes distinct.

1. **Local pack.** Run `pr validate` and `pr build` against the pinned revisions. Use `--platform gitlab` for single-theme GitLab SVGs. Return the local files and findings.
2. **Remote preview.** When remote reads are in scope, `pr attach --dry-run` reads GitHub with `gh pr view` or GitLab with `glab api`. It skips uploads and writes. A preview grants no permission to publish.
3. **Authorized publication.** Run `pr attach` without `--dry-run` only under the interaction policy above. Use the requested GitHub target or `policy.target`. On GitHub, `pr attach` defaults to auto `--pr-artifacts` (disable with `--no-pr-artifacts`): digest-verified `views/<id>.html` publish as PR Artifacts (skipped on `--allow-stale`), non-primary collapsed sub-views skip duplicate `user-attachments` uploads when published, and missing tokens or unavailable APIs fail open to `user-attachments`. If only the default applies and a description already exists, show the dry run or confirm the body target before writing. GitLab accepts only a comment at the full HTTPS MR URL.

Report the actual result. After a failed GitHub write, `attach` attempts rollback where possible. Check the reported `rollback` result and inspect the target before retrying. Recovery can fail. GitLab uploads can remain in project storage after a failed attempt.

## Missing core Skill

If the wrapper exits with `archify-pr/core-skill-missing`, the core `archify` Skill is not installed or `ARCHIFY_BIN` is wrong. Report the diagnostic and the install command it suggests to the user. Never run `npx skills add`, install, update or uninstall the core Skill yourself unless the user explicitly asks.

## Evidence rules

- Reproduce the three-dot diff the forge shows; never diff the working tree or a moved two-dot base.
- Cite repository paths and lines at the pinned revisions.
- Never write `SAFE`, `LOW RISK`, `MERGEABLE`, `NO IMPACT`, `VERIFIED PR` or any other risk verdict. Report counts, names and diagrams; the reviewer owns the verdict.
- Do not pad a pack with a view whose only content is `unchanged`.
