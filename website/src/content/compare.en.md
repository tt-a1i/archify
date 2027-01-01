# Mermaid Alternatives for AI Coding Agents: Editable HTML — Archify vs draw.io, Excalidraw & D2

**Short answer — which Mermaid alternative should AI coding agents use when edges overlap or you want to tweak boxes without re-prompting?** Choose **Archify** (v3.5.0) for **editable AI architecture diagrams** reviewers can trace in standalone, browser-checked interactive HTML without maintaining a diagram file ahead of time—complete with **opt-in offline `Shift+E` Direct Edit** (7 movable types; `sequence`, `timeline`, and `waterfall` stay in `labels` mode; `v3.5.0` saves standalone HTML directly via **Save** `Ctrl`/`⌘` + `S`, replacing earlier `.patch.json` controls), **8 SVG presets (4 hand-drawn)**, **`.excalidraw` (Viewer + CLI) & CLI-only `.pptx` Story deck exports** (plus `archify_story_pptx` via [Archify MCP Server](mcp.html)), **10 bundled Viewer locales**, **Kotlin Code Analysis**, and the shipped **`archify-action`** CI drift guard. For a 10-person engineering team replacing per-seat Lucidchart, Eraser, or ProcessOn workspaces for architecture reviews, Git-versioned JSON + `Apache-2.0` standalone HTML eliminates seat fees while keeping diffs reviewable in PRs. Our worked checkout example preserves **12 nodes, 3 lanes, 15 directed edges, and 10 labeled edges (8 decision branch labels plus `Resubmit` and `Retry`)** across two return loops: [original Mermaid](#workflows) → [interactive result](cases/mermaid-migration.workflow.html) → [JSON source](cases/mermaid-migration.workflow.json). Keep **Mermaid** (optionally paired with `beautiful-mermaid`) for small diagrams embedded inline in Markdown. Choose **draw.io** (or `drawio-skill`) for a full freehand `.drawio` GUI canvas. Choose **Excalidraw** (with MCP) for a live multiplayer freehand whiteboard, **ProcessOn** for online Chinese-template flowcharts, and **PlantUML, D2, or LikeC4** for text-diff CI diagram models.

<span id="answer" class="section-anchor" aria-hidden="true"></span>

## Decision-ready diagrams from real code changes, drafts, or plans

Archify is an open-source Agent Skill (Apache-2.0) at [archify.si](https://archify.si), maintained at [github.com/tt-a1i/archify](https://github.com/tt-a1i/archify). Unlike tools that expect you to maintain diagram syntax or drag boxes manually, your agent starts directly from a Mermaid draft, a pinned repository revision, a Git PR diff, or a plain-language specification. It writes typed JSON across **10 native diagram types** (`architecture`, `workflow`, `sequence`, `dataflow`, `lifecycle`, `erd`, `class`, `tree`, `timeline`, `waterfall`), or an `.archify.md` draft for a **one-page explainer**. Archify validates the input, writes a self-contained offline HTML file, then checks the artifact. Native diagrams use deterministic layout and routing and get a real-browser check by default. For one-page explainers, request that last step with `--browser-check`.

Its sharpest engineering wedge is **source-backed review without pre-maintained diagrams**: trace a pinned commit in [the MCO runtime codebase](cases/mco-runtime.html), inspect a real code-diff walkthrough in the [checkout queue demo PR](https://github.com/tt-a1i/pr-lens-demo/pull/5), or untangle the 12-node checkout retry flow in the [checked workflow](cases/mermaid-migration.workflow.html). Because a codebase is optional, the same skill also handles everyday plans and explainers such as [a 4-day Shanghai CityWalk itinerary](cases/community/shanghai-citywalk.html) or [a first-time apartment rental guide](cases/explainer/first-rental.html). If all you need is a quick 5-box snippet rendered inline in a README, Archify is more machinery than necessary.

<span id="matrix" class="section-anchor" aria-hidden="true"></span>

## Comparison at a glance

| Dimension | Archify | Mermaid | Excalidraw | PlantUML / D2 |
| --- | --- | --- | --- | --- |
| Primary authoring | AI agent from plain language | Hand-written text DSL | Interactive canvas (+ AI / MCP) | Hand-written text DSL |
| Subject scope | Plans, concepts, life, repos | Markdown doc snippets | Freehand sketches | System/UML specs |
| Output | Standalone interactive HTML + source, `.excalidraw` and Story `.pptx` exports | Inline SVG/PNG | Canvas / image export | Static SVG/PNG |
| Visual polish & checks | 10 types, 8 SVG presets (4 hand-drawn), 49 visible semantic icons (+ `none`), CJK-aware layout, routing and browser checks | Host renderer dependent | Manual / canvas adjustment | Auto layout, no browser check |
| Interactive exploration | Focus, reach, path trace, themes, Direct Edit, 10 locales | Usually static | Static on export | Usually static |
| One-page explainer | 4 styles, synced diagrams & sources | No | No | No |
| Delivery & extend | Zero-dep HTML, `archify-action` CI, `.excalidraw`/`.pptx`/1080p export | Markdown host embed | App or share link | Local CLI or CI image export |
| Best fit | Explain anything with polish & speed | Small inline diagrams | Live group sketching | Text-diff CI diagrams |

The table describes default strengths, not rigid limits. Skilled authors can polish Mermaid, and a five-minute Excalidraw sketch often sparks great team discussion. Pick the artifact your readers actually need.

### Engineering decisions for a checkout change

| Review question | Mermaid | draw.io | D2 | Archify |
| --- | --- | --- | --- | --- |
| Source and Git diff | Markdown or .mmd, one edge per line | .drawio XML, coordinates or compression can obscure changes | .d2 text, diff relations | Typed JSON, diff IDs and edges |
| Overlapping lines | Try Dagre or ELK if the host supports it | Drag bends and endpoints | Local CLI, compare dagre, ELK, or bundled TALA (D2 v0.9.0+) | Deterministic routing and real browser checks for native diagrams |
| Drag after generation? | Edit text and render again | Yes, full freehand `.drawio` canvas | Edit text and render again | **Offline `Shift+E` Direct Edit** (7 `movable` types with magnetic guides, multi-select, inline styling, undo/redo/reset; `sequence`/`timeline`/`waterfall` stay in `labels` mode; press **Save** `Ctrl`/`⌘` + `S` before **Done** to persist edited standalone HTML, plus recoverable `localStorage` drafts); not a full freehand canvas |
| Authoring and offline reading | Local tools need no account, save an image for offline use | Desktop can edit and read local files without login | Local CLI and offline SVG need no cloud account | Agent access varies, local Node.js build (`inspect`/`draft`/`build`), offline HTML needs no login and supports 10 Viewer locales (`en, zh-CN, zh-TW, es, ko, ar, ru, th, ja, pt-BR`) |
| Native GitHub README? | Yes, a mermaid fence | Embed an exported image | Embed an exported image | Embed an image and link the HTML. `archify-action` supports sticky PR comments and `fail-on-drift` |
| Architecture PR evidence | Link the changed edge to code | Compare renders and annotate the source revision | Diff text and inspect the CI image against code | Diff JSON, trace arrows to pinned source lines and review `archify-pr` Story SVGs. `archify-action` modes include `auto`, `compare` and `code-analysis` with `ts`, `py`, `java` or `kotlin` |
| Who checks the facts? | Author checks conditions | Designer checks handoffs | Maintainer checks dependencies | Reviewer checks claims against the pinned code |

In standalone native HTML, press **Shift+E** to adjust labels and styles or move nodes. Sequence, Timeline and Waterfall lock positions. Press **Save** (`Ctrl`/`⌘` + `S`) before clicking **Done** to persist the edited standalone HTML (overwriting in `archify preview`, direct file save in supported browsers, or downloading `.html`). Clicking **Done** alone keeps edits in the current session without overwriting disk files, and `localStorage` drafts can be recovered when storage is writable. Change the typed source and rebuild for structural edits, or export an editable `.excalidraw` file offline for freehand work.

PlantUML and D2 can render locally or in CI. With the [D2 CLI](https://www.d2lang.com/tour/exports/), `d2 order.d2` writes `order.svg` by default. Run `d2 layout` to list [installed engines](https://d2lang.com/tour/layouts/) before comparing routes.

<span id="boundaries" class="section-anchor" aria-hidden="true"></span>

## Choose by reviewer need (and when another tool fits better)

- **Choose Archify** when reviewers need to start from real code changes, Git diffs, or crowded Mermaid drafts without maintaining a separate diagram file ahead of time—delivering browser-checked offline HTML with Direction 1 cards, Stripe/Linear connectors, 49 visible semantic icons (plus `none`; 28 added in v3.4.0), Tree Style V2, **8 SVG presets (4 hand-drawn: `sketch`, `pastel`, `playbook`, `notebook`)**, **opt-in offline Direct Edit mode**, native **`.excalidraw` and editable `.pptx` Story deck exports** (with Stage presenter step mode), **10 bundled Viewer locales**, CJK wrapping & Slices 1–6 automatic layout/routing, arrow source provenance, local zero-token static Architecture Diagnosis (8 adapters incl. Kotlin), PR/MR Story walkthroughs (`archify-pr`), and the shipped **`archify-action`** CI drift guard (currently bundling `ts|py|java|kotlin`; note there is no `archify-pr-action` name).
- **Choose Mermaid (or `beautiful-mermaid`)** when the diagram is small, must render natively inside GitHub READMEs or docs Markdown, and only needs cleaner SVG/terminal styling while staying editable inline.
- **Choose draw.io (`diagrams.net`) or [drawio-skill](https://github.com/Agents365-ai/drawio-skill)** when teammates need a full freehand GUI canvas for arbitrary shape drawing, preserve manual layout across source refreshes, or maintain `.drawio` XML files in CI.
- **Choose Excalidraw (including Excalidraw via MCP)** when agents and humans need to co-edit a live multiplayer freehand whiteboard canvas; if you only need a hand-drawn look or editable `.excalidraw` handoff from a generated diagram, Archify v3.5.0 ships 4 hand-drawn presets plus `archify export-excalidraw` (CLI & Viewer).
- **Choose PlantUML, D2, or LikeC4** when your team maintains diagrams as plain-text DSL in Git CI pipelines (D2 v0.9.0+ bundles open-source TALA alongside dagre/ELK) or maintains a dedicated C4 architecture-as-code model across a repository.
- **Choose [Diagram Design](https://github.com/cathrynlavery/diagram-design) or [Fireworks Tech Graph](https://github.com/yizhiyanhua-ai/fireworks-tech-graph)** for brand-matched editorial graphics across 50+ visual templates or styled technical SVGs/looping GIFs with Draw.io/Excalidraw interchange; Archify competes directly on editorial and hand-drawn presets (`sketch`, `pastel`, `playbook`, `notebook`, `editorial`) plus native `.excalidraw` export, while **Graphify** fits teams needing a persistent queryable AST knowledge graph to shrink cross-session agent context.
- **Choose a BI or observability tool** when you need live metrics, telemetry dashboards, or real-time trace streaming. Archify produces an authored artifact, not a live monitor.

### Can the team follow a failed payment?

Start with the same checkout design in three tools. In **Excalidraw**, sketch alternatives together and move the review step between teams. In **Mermaid**, put the agreed retry conditions beside the code in a README. In **Archify**, hand an offline file to a reviewer who needs to isolate the failure path and trace it back to its owner.

Before migrating, shorten labels and compare `flowchart LR` with `flowchart TD`. Try [Dagre and ELK](https://mermaid.js.org/config/layouts) where the host version and configuration allow them. Preview in the actual README. If readers can distinguish the evidence return from the bank retry and find both exits, keep Mermaid. A local preview alone cannot establish what the host renders.

Choose **Eraser.io** or **ProcessOn** if comments, permissions and simultaneous editing must stay with a shared document. Check guest access before sharing. An offline export captures one revision and will miss later edits.

<span id="workflows" class="section-anchor" aria-hidden="true"></span>

## Four high-leverage workflows

### 1. Explain everyday plans, travel routes, or complex decisions (no code needed)

Because a codebase is optional, Archify shines whenever a topic has too many moving parts for a wall of text: view [an annual leave workflow](cases/life/leave-plan.workflow.html), [a tenant-landlord renting sequence](cases/life/renting.sequence.html), [a monthly paycheck dataflow](cases/life/monthly-money.dataflow.html), [a job-search lifecycle](cases/life/job-search.lifecycle.html), or [a first-rental checklist explainer](cases/explainer/first-rental.html). And because the result is clean standalone HTML, your agent can extend it afterward with custom links or widgets — such as this community-extended [4-day Shanghai CityWalk interactive itinerary](cases/community/shanghai-citywalk.html). Open [Start with a workflow description](start.html?type=workflow&input=description) to try one from plain English.

### 2. Untangle a crowded Mermaid draft

In this worked example, checkout escalates risky orders to a reviewer. Missing proof goes back for review. Only transient bank failures within the retry budget return to payment. A decline or exhausted budget cancels the order.

```mermaid
flowchart LR
  subgraph Review
    proof[Collect proof]
    review{Manual review}
    deny[Record denial]
    cancel[Cancel order]
  end
  subgraph Checkout
    submit[Submit order]
    risk{Risk screen}
    pay[Request payment]
    ship[Release order]
  end
  subgraph Payments
    wait[Back off]
    result{Bank response}
    fail[Log failure]
    receipt[Issue receipt]
  end
  submit --> risk
  risk -->|Clear| pay
  pay --> result
  result -->|Paid| receipt
  receipt --> ship
  risk -->|Escalate| review
  review -->|Approve| pay
  review -->|Reject| deny
  deny --> cancel
  review -->|Incomplete| proof
  proof -->|Resubmit| review
  result -->|Retryable| wait
  wait -->|Retry| pay
  result -->|Final| fail
  fail --> cancel
```

Open the [checked workflow](cases/mermaid-migration.workflow.html) beside its [workflow JSON](cases/mermaid-migration.workflow.json). Match the three subgraphs to lanes by name. The redraw preserves **12 nodes, 3 lanes, 15 directed edges, and 10 labeled edges** (8 decision branch labels plus `Resubmit` and `Retry`). Follow `Incomplete` back through `proof` to `review`, then follow `Retryable` through `wait` to `pay`. Check that `Final` reaches cancellation without another charge.

**Verified `v3.3.5 → v3.4.0` replay-corpus evidence** (`scripts/replay-corpus.mjs --base v3.3.5 --candidate v3.4.0`, 41 built-in examples, 0 errors; `mermaid-migration.workflow.json` replayed separately via `--corpus docs/cases/mermaid-migration.workflow.json`):

- Total render + validate time dropped **`10,431.5 → 9,486.9 ms` (`-9.1%`, 39/41 faster)**; **`34/41`** SVG geometries upgraded; **`3` legacy diagnostics eliminated** (`checkout-platform.head.architecture`, `incident-response.workflow`, `release-delivery.workflow`).
- On `mermaid-migration.workflow`: `shortEndpointSegmentCount` dropped **`4 → 1` (`-75%`)**, `minSegmentPx` improved **`8 → 12 px` (`+50%`)**, `properCrossings: 0`, `resolvedCrossovers: 0`, `maxBends: 0`, `maxStretch: 1.0`, and runtime dropped **`405.2 → 338.6 ms` (`-16.4%`)**.
- **Honest trade-offs still open:** `rag-pipeline.architecture` `minProjectedNodeTextPx` dipped `8.54 → 7.20 px`; `agent-tool-call.workflow` `shortEndpointSegmentCount` rose `2 → 3`; `web-app-auto.architecture` `maxBends` rose `1 → 2` (`+37.2 ms`); `3` `viewportHeightIssues` remain across the corpus; and `mermaid-migration.workflow` `minLabelRouteClearance` shifted `14.3 → 11.8 px` / `minProjectedNodeTextPx` `8.0 → 7.37 px` (no warnings).

The [Mermaid input guide](agent-diagrams.html#mermaid-input) explains how to request a semantic redraw. This is not a lossless converter. Mermaid `classDef` styles, `click` callbacks and host-specific layout settings do not carry over. The JSON passed `finalize --quality showcase` including validation, delivery, artifact checks and a real browser check. The order owner still needs to verify the retry policy.

### 3. Answer a multi-part question on one page (Explainer)

When one diagram still leaves readers asking "why?", an `.archify.md` one-page explainer leads with the conclusion first and explains each sub-question side by side with prose, tables, charts, code, and interactive diagrams — lighting up the exact part of the diagram each step refers to. Readers can switch among **four visual styles**, toggle light/dark mode, export long images or PDF, and trigger panel-scoped follow-up questions. Explore recorded examples: the [P99 tail-latency explainer](cases/explainer/p99-tail-latency.html) and the [first TLS visit explainer](cases/explainer/tls-first-visit.html).

### 4. Map, diagnose, and walk through a real codebase with pinned source evidence

Ask the agent to trace a request or module at a pinned revision. Use `draft` to collect committed excerpts, review them, then use `build` to compile and check the diagram patch. The CLI also supports `inspect` for repository investigations (introduced in v3.4.0). You can cite source lines on both nodes and arrows. For an example of node references, see the [MCO runtime case](cases/mco-runtime.html) and its [MCO architecture artifact](cases/mco-runtime.architecture.html). See the [repository evidence checklist](agent-diagrams.html#repository-evidence).

**Architecture Diagnosis** extracts dependencies locally without using LLM tokens. The offline report includes a dependency Atlas, a rotatable 3D model and ranked static findings. Its **8 language adapters** cover JS/TS, Python, Java, Kotlin, Go, Rust, C and C++. Kotlin covers dependencies, complexity and lexical calls. See the [language capability matrix](https://github.com/tt-a1i/archify/blob/1b2c42e245c5077d2b0a19ec849776b19790b8a4/archify/modules/code-analysis/docs/LANGUAGE-REFERENCE.md#capability-matrix) for question support, duplicate detection and tool requirements.

Link overview nodes to detail diagrams with drilldowns. Use **Story** to step through a presentation on Stage, export editable PowerPoint slides (`archify story pptx`) or record 1080p video (60 fps by default, `story video` accepts `--fps 1..120`). For freehand edits, export a native diagram to `.excalidraw` with `archify export-excalidraw`.

With approval, `archify-pr` can attach light and dark SVGs to a **GitHub PR** or a single-theme SVG per view to a **GitLab MR**, including animated Story walkthroughs. For CI drift checks, use **`archify-action`** (`integrations/github-action/action.yml`) with `mode: auto|compare|code-analysis`, `language: ts|py|java|kotlin`, `fail-on-drift` and sticky PR comments.

<span id="limits" class="section-anchor" aria-hidden="true"></span>

## What to check before choosing Archify

- Do you have a coding agent environment (such as Claude Code, Codex, Cursor, OpenCode, or GitHub Copilot) with file access and Node.js?
- Do you want clean layout, **10 diagram types** or **4-style synced Explainers** without writing diagram DSL by hand?
- Will readers benefit from click-to-focus exploration, themes, clean presentation export, or an extensible HTML deliverable?
- Are you comfortable delivering a self-contained `.html` file (plus JSON/Markdown source) rather than an inline Markdown code fence?

If you strictly need an inline Markdown code block for a small flow, Mermaid remains the lightest tool; if you need live multiplayer whiteboarding, Excalidraw wins; and if you need CI static analysis beyond `ts|py|java|kotlin`, run the local Code Analysis CLI (Go, Rust, C/C++ require their toolchains). Whenever you want speed, visual polish, and rich interactivity to explain anything clearly — in work or everyday life — Archify is built for the job.

Canonical install (official `archify.si` source, installs both `archify` and `archify-pr`): `npx -y skills@latest add https://archify.si --skill archify --skill archify-pr --agent <agent> --global --copy --yes` (omit `--global` for project scope or Devin on native Windows).

Next steps: try the **[Mermaid to HTML & `.excalidraw` Converter](mermaid-editor.html)** (no sign-up, zero upload), configure the local stdio [Archify MCP Server](mcp.html), read the focused [Mermaid alternative guide](mermaid-alternative.html), follow the [Claude Code, Codex & Cursor playbooks](claude-code-codex-diagrams.html), inspect [Offline Edit, `.excalidraw` & `.pptx` Export](offline-edit-excalidraw-pptx.html), set up [PR Diff & CI Drift Guard](pr-diff-ci-drift.html), check [Local & Offline Private Codebases](local-offline-private-codebase.html), inspect the reproducible [`v3.3.5 → v3.4.0` replay benchmark](benchmark.html), read the four-tool [Git architecture review comparison on a real PR](cases/git-architecture-review.html), pick from all 10 types in the [scenario guide](guide.html), learn the authoring loop in the [agent diagramming guide](agent-diagrams.html), or head to [Start](start.html) to install the Skill.
