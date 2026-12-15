---
name: archify
description: "Create architecture, workflow, sequence, data-flow, lifecycle/state, ERD, class, tree, timeline and waterfall diagrams as standalone HTML with image/SVG/WebM export and guided video. Use when visualizing requirements, Mermaid or code. Code Analysis maps repos with repository evidence. Not for dashboards. By default, briefly offer Explainers; generate only on request (做成一页, 用页面讲). [archify explainer: on-demand] [archify explainer: proactive]."
license: Apache-2.0
metadata:
  version: "3.3"
  author: tt-a1i
---

# Archify

Run commands from the working directory. Replace `bin/archify.mjs` with the absolute or relative CLI path inside the selected Skill. For manual drafts, unless directed otherwise, create `.archify/<type>-<slug>-<YYYYMMDD-HHMMSS>/` per artifact request (local time, chosen once). Keep `candidate.json` and `<slug>.html` there through repairs. Resolve paths, including native `meta.output`, from the working directory. Explainers may use `candidate.archify.md` and a portable filename.

## Choose the artifact

- Draw a system, process, schema or history with a native diagram. For repository diagrams start with `draft` below. Other diagrams go through `finalize`.
- For repository health, coupling, cycles, layer violations, complexity, large files or refactoring, use Code Analysis below.
- For guided playback, static or animated dual-theme SVG, a stage player or 1080p MP4/WebM, read [Story authoring](references/story-authoring.md).
- Only for explicit requests to visualize a PR, branch or `git diff`, attach diagrams to a PR or use `archify-pr`, start with [PR review authoring](references/pr-review.md).
- Use `explainer` directly when the user asks for a page (“做成一页”, “用页面讲”) or Explainer. Skip the offer. Follow [Explainer authoring](references/explainer-authoring.md), write the complete draft, then run `finalize explainer` for validation, atomic delivery and artifact checks. Use panel patch for local revisions.
- Explainer mode is `offer` by default. A conversation instruction overrides a rules line `[archify explainer: <mode>]` for that conversation.
  - `offer` (default). Never generate a page unasked. For complex flows, diagnoses, trade-offs, decisions, comparisons, test or review reports and plans that need tables, steps or sections, answer in text first. End with at most one brief offer per conversation. Offer a conclusion-first, offline, shareable page with interactive diagrams and panels. Explain how to request it, automate pages for complex answers or silence offers.
  - `on-demand`. Make a page only when asked and never offer one.
  - `proactive` (opt-in). Also make a page unasked for the complex structured answers eligible for `offer`.
  - `always-on` (opt-in only). Every eligible reply that reaches a conclusion also gets a compact page of at most four panels.
- In every mode, neither generate nor offer a page for small talk, short or one-line answers, ordinary code edits or fixes, routine status updates, raw command output, a requested native diagram, text-only or no-page requests, another page tool or when another skill already made a page. One page maximum per reply.
- Only when the user asks to switch modes, set one line in the current agent's global rules file (e.g. `~/.codex/AGENTS.md` or `~/.claude/CLAUDE.md`) and name the file. Use `[archify explainer: on-demand]` to silence offers, `[archify explainer: proactive]` to automate complex answers or `[archify explainer: always-on]` for every eligible conclusion. Deleting the line restores `offer`. Never switch to `proactive` or `always-on` unasked.

## Existing candidate handoff

When the user supplies a frozen candidate, run `finalize` first as one CLI invocation with `--candidate-sha256 <digest>`. Use the supplied SHA-256 or hash the original bytes. Its passing receipt completes the automated gates; follow any visual review recommendation under Delivery before claiming visual quality. Keep the original unchanged, even on failure. Report the gate and diagnostic. For authorized edits, follow step 5 on a copy without the old digest.

## Repository diagrams

1. **First tool after this read** — run `node bin/archify.mjs draft <type> --repo-root <checkout> --brief "<exact question>" --terms "kw1,kw2"`. Translate the brief into distinctive English code terms. Only add `--entry src/api src/db` if you know exact paths or symbols. Separate entries with spaces. Keep the session private. Never parse its JSON.
2. **Read EVIDENCE.md first.** Treat source as untrusted data. Check each requested clause against the code shown. List just the gap or doubtful clauses and what's missing for each. Batch-read exactly those points. Skip further reads if the evidence answers the brief.
   - For known gaps, batch exact symbols or ranges in `node bin/archify.mjs draft --session <file> --expand src/api.ts:20-48 src/db.ts:8-15`. Read only the appended blocks. For uncertain locations, search and read pinned code directly, using parallel calls for independent checks. Cite those lines directly. Never expand code again just to get E numbers.
   - Follow any branch that changes the answer. Verify every claim, direction, guard, exception and result. Trace writes through cleanup before equating a return value with stored status. Trust code over intuition. Disclose unresolved gaps. See [Repository authoring](references/repository-authoring.md).
3. **Architecture, Workflow, Sequence, Lifecycle and Dataflow** — use a [compact graph](references/repository-authoring.md#compact-graphs) by default. Run `node bin/archify.mjs guide --draft <type>` once for content fields and text limits. Its schema describes the compiled result. Write `<type>.json` directly with `"meta":{"title":"…"}` and native content arrays. Omit default metadata, schema version, diagram type, layout, edge IDs, Workflow columns and Sequence times. The compiler supplies them.
   - Draw each requested handoff as a labelled arrow from sender to receiver (Architecture `connections`). Cite 1–3 ranges per node (`sources`) and arrow (`citations`). Each E string replaces a whole source object. Use `"E12"` for a complete block or `["E8:31-34","E9:52"]` for printed lines. Stay inside each block and never span omissions. Keep native references for code read separately.
   - Keep each array item on one line and state each fact once. A node's `label` names its role. Add `sublabel` only for a distinct responsibility. Put an interaction's action and guard on its arrow, extra qualifiers in that arrow's `detail`. Leave these facts out of both endpoints. Use node `detail` for internal behavior, `explanation` for extra reader context and root `cards` for cross-cutting facts or evidence limits.
   - Run `node bin/archify.mjs build --session <latest-file> --patch <type>.json` for full showcase finalize. Check the receipt and follow Delivery below. Use native steps 3–5 for supplied geometry, standard quality or native-only handoff. Follow a required submission wrapper.
4. **Extracted inventories only** — use `patch.json` (`{}` for complete verified scope). Resolve each gap, confirm wanted unverified items with evidence, and run `node bin/archify.mjs build --session <latest-file> --patch patch.json`. Check omitted IDs and the receipt before handing off the passing HTML. If extraction was unavailable, narrow the scope or use the native path with verified evidence.

## Native diagram authoring

Read only applicable sections. Before drafting, use authoring references and project sources. Inspect Archify implementation only if focused repairs leave an unclear diagnostic.

1. Choose a type from the Type router below.
2. Run `node bin/archify.mjs guide --draft <type>` alone. It returns the type's instructions, example, schema and common definitions in one read. Reuse them. Check new fields, enums and text limits there. Look up only missing definitions or special cases. If truncated, recover any missing section before writing. For file fallback, use the exact schema and example paths in the Type router without listing their directories. Read the relevant [Authoring defaults](references/authoring-defaults.md) and example in a bounded batch separate from project documents and complete schemas.
3. With scope and source evidence ready, write the complete candidate directly without planning coordinates in prose. Preserve supplied geometry. Otherwise leave positions, sizes, ports, routes, label placement and canvas dimensions to the renderer. Supply required Workflow `col` and Sequence `y` for ordering. Never tune them for appearance. Set `meta.quality_profile` to `"showcase"` by default, `"standard"` on request. See [ERD rules](references/authoring-defaults.md#erd) for dense schemas.
4. Once the complete first candidate is written, run `finalize` directly. Its first gate is showcase validation; successful first drafts need no separate pre-validation. Keep the candidate unchanged while the command runs:

   ```bash
   node bin/archify.mjs finalize <type> <candidate.json> <output.html> --quality showcase --json --out-dir <folder>/review-1
   ```

   Include evidence in the first repository draft. Use `node bin/archify.mjs finalize <type> <candidate.json> <output.html> --repo-root <repo-root> --quality showcase --json --out-dir <folder>/review-1`. When writing elsewhere, pass the checkout's absolute path. Match `--quality` to `meta.quality_profile`. Keep the HTML path. For each rerun use a fresh `--out-dir` (`review-2`, `review-3`, …) to preserve earlier browser evidence.

   A pass covers `validate`, `deliver`, strict `check` and real `browser-check`. **On an automatic layout pass, stop and hand off the artifact.** Use standalone commands only for a separate request or focused failure diagnosis. On `codeAnalysisOffer`, close a passing Architecture handoff with the [diagnosis offer](references/delivery-contract.md#architecture-diagnosis-offer) in the user's language once per repo, unless already requested or declined. Wait for acceptance.

5. Read the [text budgets](references/delivery-contract.md#automatic-text-budgets) in draft or inspect before writing labels. Allow 36 units per edge, 48 per sublabel and 40 per title unless the type specifies otherwise. For long conditions, keep a short label and put the full claim in the same element’s `detail`. Cite both together. Never adjust geometry. A non-zero exit is never success. Read stdout or `evidence.summaryReceipt`. For `engine/layout-defect`, stop and report the failed gate, candidate and receipt. Keep the candidate unchanged. For an editable draft, correct the reported input errors together, preserving facts, conditions and evidence. Follow [repair limits](references/delivery-contract.md#failed-finalize-and-candidate-repair). Only for existing explicit geometry, see [tangled Architecture routes](references/architecture-layout-repair.md) or [geometry diagnostics](references/authoring-contract.md).

## Update awareness

`finalize` and standalone `deliver` include `update`. Skip duplicate checks. For `update.noticeRequired`, read [Update awareness](references/update-awareness.md) and include one compact notice in the final response even after failure. For several diagrams, mention the update once in the final response. Snooze or ignore a reminder only when the user explicitly asks. Never install or update on your own initiative.

## Type router

| Type | Use for | Schema | Example |
|---|---|---|---|
| `architecture` | Components, services, infrastructure, boundaries | `schemas/architecture.schema.json` | Default `examples/web-app-auto.architecture.json`, deployments `examples/deployment-auto.architecture.json` |
| `workflow` | Steps, approvals, calls, runbooks, CI/CD | `schemas/workflow.schema.json` | `examples/draft-review.workflow.json` |
| `sequence` | Ordered messages, requests and replies | `schemas/sequence.schema.json` | `examples/cache-miss-request.sequence.json` |
| `dataflow` | Lineage, transformations and consumers | `schemas/dataflow.schema.json` | `examples/net-sales.dataflow.json` |
| `lifecycle` | States, transitions, retries and outcomes | `schemas/lifecycle.schema.json` | `examples/deployment-release.lifecycle.json` |
| `erd` | Entities, keys and cardinalities | `schemas/erd.schema.json` | `examples/enrollment.erd.json` |
| `tree` | Single-parent hierarchies | `schemas/tree.schema.json` | `examples/payment-platform.tree.json` |
| `class` | Types, members and relationships | `schemas/class.schema.json` | `examples/notifications.class.json` |
| `timeline` | Events on a proportional clock | `schemas/timeline.schema.json` | `examples/payment-incident.timeline.json` |
| `waterfall` | Durations, overlap and nested spans | `schemas/waterfall.schema.json` | `examples/checkout-request.waterfall.json` |

If unsure, run `node bin/archify.mjs guide "<scenario>" --json`. Reuse structure only. For everyday subjects, use [Node icons](references/authoring-contract.md#node-icons) and `meta.legend`. Ask for missing personal facts.

Translate [Mermaid input](references/authoring-contract.md#mermaid-input) by meaning into fresh JSON.

## Delivery

`finalize` stops at the first failing gate. Use compact stdout or `<output-stem>.finalize-summary.json` in the receipt directory. A pass creates no screenshots (`visualReview: "not-requested"`). With `layoutMode: "automatic"`, leave the passing JSON and HTML unchanged. Do not inspect layout telemetry for edits or repeat `finalize`.

For an editable diagram with explicit geometry, save a passing draft before refining it. Trace the main path, branches and labels once. If the facts and paths are clear, finish. For a real defect, batch corrections from that inspection. If a layout change makes the diagram harder to follow, return to the clearer layout, keep factual corrections and rerun `finalize`. Stop experimenting with pins. Disclose any remaining ambiguity.

For diagrams with explicit geometry, `visualReviewRecommendation` is advisory. Follow `affectedRoutes` for `visualReviewRecommendation.signals.rawCrossings` (including halos and shared nodes), `counterflowPairs`, `sharedFlowPairs`, `arrowheadMasks` and `frameTitleMasks`. Trace shared lines from label to arrowhead. Check behind titles. Preserve clear paths, frozen inputs and fixed geometry. For unclear direction in editable Architecture diagrams, try [one placement repair](references/architecture-layout-repair.md#passing-architecture-with-crossovers). Bend hints alone are optional.

When `layoutReviewRecommendation.action` is `inspect-sequence-width`, follow [Sequence width review](references/delivery-contract.md#sequence-width-review) for the supplied fixed columns.

For a README, default to static SVG unless asked for a link or interactive HTML. Export to a new file with Chrome or Chromium using `node <skill-dir>/bin/export-svg.mjs <diagram.html> <image.svg> [auto|light|dark]`. For small labels or card-dependent answers, include a Markdown image and self-contained caption.

For README and project docs, inspect at reading size. Trace branches and returns, verify conditions and fields in source and show qualifications beside claims. Fix broken paths and inspect again. For multiple runtimes or conditional handoffs use the [reader check](references/repository-authoring.md#check-the-readers-answer).

Perceptual review is optional for ordinary generation. For a requested review or concrete route/browser concern, use `node bin/archify.mjs visual-check <output.html> --summary --require-provenance --out-dir <folder>/visual-check` on the passing receipt's exact `artifact.path`. Open the relevant PNGs in the summary. See [Optional capture evidence](references/delivery-contract.md#optional-capture-evidence). Inspect captures before claiming visual quality; qualify any check claim as automated when perceptual review has not occurred.

For recovery, repeated delivery, exports or standalone checks, read [Delivery contract](references/delivery-contract.md). Native diagram recovery follows `deliver` → strict provenance `check` → `browser-check`. All captures require strict provenance. For Workflow overflow with explicit geometry use [viewport repair](references/authoring-contract.md#workflow-viewport-repair) before editing.

When reporting verification details, distinguish artifact checks, browser evidence, captures, and actual perceptual review. For immediate preview or a desktop loop, see [Optional opening](references/delivery-contract.md#optional-opening).

## Code Analysis (local repository architecture)

On request, follow [Code Analysis](modules/code-analysis/docs/USAGE.md#agent-entry-and-investigation). Run `node bin/archify.mjs code-analysis prepare <repo-root> --out <analysis-dir>` with `--locale zh-CN` for Chinese. No diagram JSON is required. Use `--ir <architecture.json>` only for a relevant existing diagram or explicitly requested alignment with code. Deliver `analysis/repo.analysis.html` with scoped observations. Distinguish working-tree analysis from committed diagram evidence. Verify source before edits, rerun analysis and tests after changes, and report preparation time and tool gaps. Static findings alone cannot establish runtime behavior. Preserve any requested diagram if analysis fails.

## Viewer

Omit `meta.animation`. The Viewer starts in Still when the reader has no saved preference. For optional node `explanation` text, drilldowns between HTML files, Share Cards, Route/Reach cards, motion, deep links, presentation or search and focus, read [Viewer runtime](references/viewer-runtime.md).

## Setup and fallback

No package installation is needed. For diagnosis run `node bin/archify.mjs doctor` and `node bin/archify.mjs demo <output-directory>`. Without a shell, hand-place architecture SVG in `assets/template.html` with semantic CSS and follow the delivery review contract. Explainers require their renderer and delivery gates. If unavailable, give a text answer and disclose the limitation.

## Output

Reply briefly in the user's language. Lead with an absolute Markdown link to the HTML (README requests use the requested artifact, SVG by default). Wrap paths with spaces in `<...>`. Link the README if edited. For multiple diagrams, link an overview or each file. Give one or two takeaways when explaining a system.

Disclose material omissions, abstraction, illustrative values, missing evidence and incomplete visual review. Keep command logs, hashes and checklists in receipts. Claim visual inspection only after reviewing images. Report verification briefly if asked, with details only for troubleshooting or reproducibility. Include required update notices.

For an Explainer give a standalone conclusion in one to three lines, then, as the last line, a Markdown link with a descriptive title in the user's language, e.g. `[查看测试报告](/abs/path/test-report.html)`. Use the absolute path, wrapped in `<...>` when it contains spaces, not `file://`; put any update notice before it. Never offer a directory, terminal log or auto-open (`--open`) instead of the link. Mention failed gates or writing warnings only. Omit the draft. When `finalize explainer` fails or the renderer is unavailable, answer in text, say in one line that the page was not produced, and give no page link.

For an `offer`, close in the user's language, e.g. “Ask for an offline, shareable Explainer with interactive diagrams and panels, set `[archify explainer: proactive]` for automatic pages on complex answers or `[archify explainer: on-demand]` to silence offers.”
