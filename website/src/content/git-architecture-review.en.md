# Mermaid vs draw.io vs D2 vs Archify for Git Architecture Reviews

**Short answer:** For software architecture reviews in Git repositories, pick **Mermaid** for small inline PR descriptions and ADRs, **D2** (v0.9.0+ bundles open-source MPL-2.0 TALA alongside dagre and ELK) for clean text-diffed multi-service diagrams rendered in CI, **draw.io** when teams need manual drag-and-drop canvas precision, and **Archify** when reviewers want an AI coding agent to start directly from a real Git diff (`baseSha..headSha`) and deliver a browser-checked offline HTML review artifact linked to pinned source code—without maintaining a diagram file ahead of time.

<span id="review-pr" class="section-anchor" aria-hidden="true"></span>

## One real pull request, three concrete review traps

Most tool comparisons stop at feature checkboxes. To make the trade-offs verifiable, we evaluate all four tools against the same real billing refactor PR: [tt-a1i/pr-lens-demo#5](https://github.com/tt-a1i/pr-lens-demo/pull/5) (three-dot diff from base `e3a00b08` to pinned head [`8bcb443e82d1da97c78aa6d626ad6e18ec54120b`](https://github.com/tt-a1i/pr-lens-demo/commit/8bcb443e82d1da97c78aa6d626ad6e18ec54120b)).

The PR replaces synchronous single-user charging (`src/billing/chargeSingleOrder.ts` and `src/billing/sendReceiptSync.ts`, both deleted) with an organization-scoped checkout route, an idempotency helper, a queue wrapper, a worker, and a destructive SQL migration. On paper, the PR title promises *"async org checkout queue with idempotency"*. Reading the pinned source reveals three traps that a superficial architecture diagram can easily hide:

| Review question | Verifiable answer in pinned commit `8bcb443e` | Pinned source evidence |
| --- | --- | --- |
| **1. Does `HTTP 202` mean the payment succeeded?** | **No.** `postCheckout()` only accepts and queues the request (`status: "queued"`); Stripe charging moved to `processOrgCheckout()`. | [`src/routes/checkout.ts#L28-L34`](https://github.com/tt-a1i/pr-lens-demo/blob/8bcb443e82d1da97c78aa6d626ad6e18ec54120b/src/routes/checkout.ts#L28-L34) |
| **2. Does `claimCheckoutLock()` prevent duplicate charges in Redis?** | **Not yet.** Despite the Redis comment, the stub discards `redisKey` and unconditionally returns `{ acquired: true }`. | [`src/lib/idempotency.ts#L7-L15`](https://github.com/tt-a1i/pr-lens-demo/blob/8bcb443e82d1da97c78aa6d626ad6e18ec54120b/src/lib/idempotency.ts#L7-L15) |
| **3. Does `enqueueCheckoutJob()` persist jobs or invoke the worker?** | **Not yet.** It returns `{ jobId: "job_" + invoiceId }` in memory with no broker call and no wiring to `processOrgCheckout()`. | [`src/queue/checkoutQueue.ts#L9-L11`](https://github.com/tt-a1i/pr-lens-demo/blob/8bcb443e82d1da97c78aa6d626ad6e18ec54120b/src/queue/checkoutQueue.ts#L9-L11) |

In addition, [`db/migrations/0002_org_billing.sql#L2-L12`](https://github.com/tt-a1i/pr-lens-demo/blob/8bcb443e82d1da97c78aa6d626ad6e18ec54120b/db/migrations/0002_org_billing.sql#L2-L12) drops `users.stripe_customer_id` and `invoices.user_id`, introduces `org_id` plus a unique `invoices_idempotency_key_idx`, and widens `amount_cents` to `bigint`, while synchronous receipt email delivery (`sendReceiptSync.ts`) is removed with no replacement in [`src/workers/processOrgCheckout.ts#L8-L32`](https://github.com/tt-a1i/pr-lens-demo/blob/8bcb443e82d1da97c78aa6d626ad6e18ec54120b/src/workers/processOrgCheckout.ts#L8-L32).

<span id="matrix" class="section-anchor" aria-hidden="true"></span>

## Side-by-side comparison for Git architecture reviews

| Review criterion | Mermaid | draw.io (`diagrams.net`) | D2 (v0.9.0+) | Archify (`archify` + `archify-pr`) |
| --- | --- | --- | --- | --- |
| **Git diff & PR reviewability** | Best for tiny diagrams: plain text inside Markdown / `.mmd`. | Weakest for text review: `.drawio` XML mixes geometry, IDs, and style; needs visual diff or exported image. | Strong: clean declarative `.d2` relations and nested containers diff neatly in Git. | Structured typed JSON + `Before / Delta / After` change marks + arrow source provenance; `archify-pr` and shipped **`archify-action`** CI drift guard write local light/dark SVGs, post sticky comments with a copyable snippet (or inline previews when `preview-base-url` hosts the files), and run `fail-on-drift` checks. |
| **GitHub / GitLab native rendering** | Native in Markdown, PR descriptions, and ADRs with zero CI step. | Requires committing exported SVG/PNG alongside `.drawio`. | Requires local CLI or CI step (`d2` → SVG/PNG) for GitHub/GitLab. | Writes light/dark SVGs in GitHub PR (`archify-action`, `mode`: `auto`, `compare`, `code-analysis`; inline preview requires hosted files + `preview-base-url`) or attaches animated Story SVG in GitLab MR (`pr build` + `pr attach`) + links standalone offline HTML in 10 locales. |
| **Catching the 3 PR code-truth traps** | Manual: Mermaid has no source binding; an author or agent can accidentally draw a solid arrow to Redis or Stripe. | Manual: GUI boxes show intent unless the author links files and commits by hand. | Manual: clean syntax, but no built-in diff extraction or source-pinned verification card. | Agent-driven from `baseSha..headSha` (`inspect`/`draft`/`build`) with pinned source references per node, arrow source provenance, and explicit caveats—never issuing automatic SAFE/MERGEABLE verdicts. |
| **Edge routing & nested boundaries** | Fine under ~12–15 nodes; crowded cross-lane retries often need ELK or splitting. | Full manual control over bends, waypoints, and cloud icons. | Strong automatic orthogonal routing with bundled dagre, ELK, and open-source TALA (MPL-2.0). | Slices 1–6 automatic layout & corridor routing with CJK wrapping, Direction 1 cards, Stripe/Linear connectors, 8 SVG presets (4 hand-drawn), and default real-browser overlap checks. |
| **Interactive blast-radius tracing** | Mostly static inside PRs. | Static once exported to PNG/SVG; editable in GUI. | Static SVG/PNG in CI unless wrapped in a custom viewer. | Zero-dependency offline HTML: search nodes, click to isolate upstream/downstream reach, inspect pinned files, toggle Stage presenter step mode, export `.excalidraw`, and switch light/dark themes (editable `.pptx` Story decks via CLI `archify story pptx`). |
| **Repository-wide static diagnosis** | None built in. | None built in. | None built in. | Built-in local deterministic static Architecture Diagnosis (zero LLM token cost across **8 adapters**: JS/TS, Python, Java, **Kotlin**, Go, Rust, C, C++; `archify-action` bundles `ts`, `py`, `java`, `kotlin`). |
| **Manual drag-and-drop after generation** | No (edit text and re-render). | Yes (full freehand GUI editor; `drawio-skill` preserves manual layout across refreshes). | No (edit `.d2` and re-render). | **Opt-in offline Direct Edit mode** (`#1807`: magnetic alignment guides, multi-select, inline styling, undo/reset, JSON patch recovery); not a full freehand GUI canvas. |

<span id="tool-inputs" class="section-anchor" aria-hidden="true"></span>

## How each tool represents the same PR change

### 1. Mermaid: fastest inline PR summary

Mermaid works best when you want a compact block that renders natively inside the GitHub PR description with zero build tooling:

```mermaid
flowchart LR
  Client -->|POST /checkout| Route[postCheckout -> 202 queued]
  Route -->|stub: always acquired=true| Lock[claimCheckoutLock]
  Route -->|stub: returns jobId only| Queue[enqueueCheckoutJob]
  Worker[processOrgCheckout] -. unwired in PR .-> Stripe[Stripe PaymentIntents]
```

**Trade-off:** Anyone reading the PR sees the shape immediately, and editing one line produces a clean Git diff. However, Mermaid cannot enforce whether `claimCheckoutLock` actually calls Redis, and once you add the deleted legacy path (`chargeSingleOrder` + `sendReceiptSync`), the SQL migration blast radius, and per-file permalinks, inline Mermaid quickly becomes dense.

### 2. D2: cleanest text-diffed architecture-as-code

D2 gives teams nested containers and modern layout engines (`d2 --layout=tala` or `d2 --layout=elk`, with TALA open-sourced under MPL-2.0 and bundled since D2 v0.9.0):

```text
direction: right

api: Checkout API {
  route: "postCheckout (HTTP 202 queued)"
  lock: "claimCheckoutLock (stub: acquired=true)"
  queue: "enqueueCheckoutJob (stub: jobId only)"
  route -> lock
  route -> queue
}

async: Async Worker (unwired in PR) {
  worker: "processOrgCheckout"
  stripe: "Stripe PaymentIntents"
  worker -> stripe
}

db: Database Migration 0002 {
  invoices: "invoices (+org_id, +idempotency_key, -user_id)"
  users: "users (-stripe_customer_id)"
}
```

**Trade-off:** Cleanest plain-text PR diffs for long-lived architecture-as-code repositories. The trade-off is operational: GitHub does not render `.d2` natively, so you must run `d2` locally or in CI, and D2 itself does not inspect Git diffs or pin source files to clickable review cards.

### 3. draw.io (`diagrams.net`): best when humans keep dragging shapes

In draw.io (standalone desktop/web, official MCP, or `drawio-skill`), an engineer or agent generates a `.drawio` XML file and commits an exported SVG/PNG alongside it.

**Trade-off:** Unmatched when architects need exact manual geometry, vendor cloud icon packs, or persistent manual positioning during design workshops. For routine Git PR reviews, however, raw `.drawio` XML diffs are noisy whenever coordinates shift, and keeping `.drawio` synchronized with fast-moving code changes adds maintenance friction.

### 4. Archify (`archify` + `archify-pr`): code-diff-first interactive review

With Archify v3.4.0, you do not need to maintain a diagram file before opening a PR. Inside Claude Code, Codex CLI, Cursor, OpenCode, GitHub Copilot, or Devin, `archify-pr` reads the pinned three-dot diff (`git merge-base` → `headSha`), checks materiality, builds a structured manifest marking added, modified, and removed components, validates geometry and browser rendering, and delivers:

- **Light and dark SVGs** attached to the GitHub PR comment (or an animated Story SVG for GitLab MRs built via `pr build --platform gitlab` and uploaded/posted via `pr attach`);
- **Automated CI checks via `archify-action`** (`integrations/github-action/action.yml`: `mode: auto|compare|code-analysis`, `language: ts|py|java|kotlin`, all 8 SVG presets incl. 4 hand-drawn styles, sticky PR comments, and `fail-on-drift`; distinct from the Skills, with no Action named `archify-pr-action`);
- **A standalone offline HTML artifact** in 10 bundled Viewer locales where reviewers click `postCheckout`, `claimCheckoutLock`, or `enqueueCheckoutJob` to trace downstream impact, inspect arrow source provenance, toggle **offline Direct Edit mode** (`#1807`), step through **Stage presenter mode**, or export **`.excalidraw`** (editable **`.pptx` Story decks** are exported separately via CLI `archify story pptx`);
- **Optional local static Architecture Diagnosis** (`archify code-analysis prepare <repo>`) with zero LLM token cost across **8 language adapters** (JS/TS, Python, Java, **Kotlin**, Go, Rust, C, C++).

```bash
# Install both core archify and companion archify-pr skills
npx -y skills@latest add https://archify.si \
  --skill archify --skill archify-pr \
  --agent claude-code --global --copy --yes
```

<span id="selection-rule" class="section-anchor" aria-hidden="true"></span>

## Practical selection rule for engineering teams

- **Start with Mermaid** when the change fits in under ~12 nodes and must live inline in a README, ADR, or quick PR summary.
- **Choose D2** when your team maintains permanent diagrams-as-code in Git, wants readable text diffs for nested systems, and already renders SVGs in CI.
- **Choose draw.io (or `drawio-skill`)** when human drag-and-drop precision and long-term manual layout preservation matter more than textual Git diffs.
- **Choose Archify (`archify` + `archify-pr`)** when you want coding agents to start directly from real Git diffs, codebases, or tangled Mermaid drafts and hand reviewers a browser-checked offline interactive HTML artifact with pinned source evidence.

<span id="limits" class="section-anchor" aria-hidden="true"></span>

## Evidence boundaries and limits

- All code claims on this page are pinned strictly to [`tt-a1i/pr-lens-demo#5`](https://github.com/tt-a1i/pr-lens-demo/pull/5) at commit `8bcb443e82d1da97c78aa6d626ad6e18ec54120b` (base `e3a00b089748830a724dd51ae565ac03707c8c2a`). They do not describe later commits or production runtime behavior.
- Automated layout and browser checks verify diagram structure and readability, not business correctness. Neither Archify nor any other diagram tool replaces reading the diff, running tests, or human approval.
- `archify-action` currently bundles Code Analysis adapters for `ts` (JS/TS), `py`, `java`, and `kotlin`; Go, Rust, and C/C++ require local toolchains via the CLI.

Next steps: follow the step-by-step [Claude Code, Codex & Cursor playbooks](claude-code-codex-diagrams.html), configure automated CI checks in [PR Diff & CI Drift Guard](pr-diff-ci-drift.html), check [Local & Offline Private Codebases](local-offline-private-codebase.html) and [Offline Edit, `.excalidraw` & `.pptx` Export](offline-edit-excalidraw-pptx.html), or compare retry-loop layouts in the [Mermaid alternative guide](mermaid-alternative.html).

Next steps: compare coding-agent diagram skills on [Mermaid Alternatives & Tool Comparison](compare.html), follow the [PR diff walkthrough guide](agent-diagrams.html#pr-diff), or inspect a full repository case in [the MCO runtime source case](cases/mco-runtime.html).
