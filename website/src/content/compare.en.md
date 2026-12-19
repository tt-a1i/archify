# Mermaid Alternatives for AI Coding Agents: Archify vs draw.io, Excalidraw, PlantUML & D2

**Short answer — which Mermaid alternative should AI coding agents use when edges overlap?** Choose **Archify** when reviewers need to trace complex retry paths or real code changes in a standalone, browser-checked interactive HTML diagram without maintaining a diagram file ahead of time. Our worked checkout example preserves **12 nodes, 15 directed edges, and all 8 decision labels** across two return loops: [original Mermaid](#workflows) → [interactive result](cases/mermaid-migration.workflow.html) → [JSON source](cases/mermaid-migration.workflow.json). Keep **Mermaid** (optionally paired with `beautiful-mermaid`) for small diagrams embedded inline in Markdown. Choose **draw.io** (or `drawio-skill`) for an editable `.drawio` file you keep refining in a GUI. Choose **Excalidraw** (with MCP) for a shared freehand whiteboard, **ProcessOn** for online Chinese-template flowcharts, and **PlantUML, D2, or LikeC4** for text-diff CI diagram models.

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
| Output | Standalone interactive HTML + source | Inline SVG/PNG | Canvas / image export | Static SVG/PNG |
| Visual polish & checks | 8 presets, 50 semantic icons, routing and browser checks | Host renderer dependent | Manual / canvas adjustment | Auto layout, no browser check |
| Interactive exploration | Focus, reach, path trace, themes | Usually static | Static on export | Usually static |
| One-page explainer | 4 styles, synced diagrams & sources | No | No | No |
| Delivery & extend | Zero-dep HTML + image/PDF export | Markdown host embed | App or share link | Local CLI or CI image export |
| Best fit | Explain anything with polish & speed | Small inline diagrams | Live group sketching | Text-diff CI diagrams |

The table describes default strengths, not rigid limits. Skilled authors can polish Mermaid, and a five-minute Excalidraw sketch often sparks great team discussion. Pick the artifact your readers actually need.

### Engineering decisions for a checkout change

| Review question | Mermaid | draw.io | D2 | Archify |
| --- | --- | --- | --- | --- |
| Source and Git diff | Markdown or .mmd, one edge per line | .drawio XML, coordinates or compression can obscure changes | .d2 text, diff relations | Typed JSON, diff IDs and edges |
| Overlapping lines | Try Dagre or ELK if the host supports it | Drag bends and endpoints | Local CLI, compare dagre, ELK, or bundled TALA (D2 v0.9.0+) | Deterministic routing and real browser checks for native diagrams |
| Drag after generation? | Edit text and render again | Yes, reopen .drawio | Edit text and render again | Optional Direct Edit (`Shift+E`) on supported layouts |
| Authoring and offline reading | Local tools need no account, save an image for offline use | Desktop can edit and read local files without login | Local CLI and offline SVG need no cloud account | Agent access varies, local Node.js build, offline HTML needs no login |
| Native GitHub README? | Yes, a mermaid fence | Embed an exported image | Embed an exported image | Embed an image and link the HTML |
| Architecture PR evidence | Link the changed edge to code | Compare renders and annotate the source revision | Diff text and inspect the CI image against code | Diff JSON and trace paths to supplied file and commit references |
| Who checks the facts? | Author checks conditions | Designer checks handoffs | Maintainer checks dependencies | Reviewer checks claims against the pinned code |

In standalone native HTML, press **Shift+E** to adjust labels and styles or move nodes. Sequence, Timeline and Waterfall lock positions. **Done** keeps edits on the current page. Reopening shows the original, so copy or download the JSON patch to reapply it later. Change the source and rebuild for structural edits, or export an editable `.excalidraw` file offline for freehand work.

PlantUML and D2 can render locally or in CI. With the [D2 CLI](https://www.d2lang.com/tour/exports/), `d2 order.d2` writes `order.svg` by default. Run `d2 layout` to list [installed engines](https://d2lang.com/tour/layouts/) before comparing routes.

<span id="boundaries" class="section-anchor" aria-hidden="true"></span>

## Choose by reviewer need (and when another tool fits better)

- **Choose Archify** when reviewers need to start from real code changes, Git diffs, or crowded Mermaid drafts without maintaining a separate diagram file ahead of time—delivering browser-checked offline HTML with upstream/downstream path tracing, pinned source evidence, local zero-token static Architecture Diagnosis, and PR change walkthroughs such as the [checkout queue demo PR](https://github.com/tt-a1i/pr-lens-demo/pull/5).
- **Choose Mermaid (or `beautiful-mermaid`)** when the diagram is small, must render natively inside GitHub READMEs or docs Markdown, and only needs cleaner SVG/terminal styling while staying editable inline.
- **Choose draw.io (`diagrams.net`) or [drawio-skill](https://github.com/Agents365-ai/drawio-skill)** when teammates need to keep dragging shapes in a GUI editor, preserve manual layout across source refreshes, or maintain `.drawio` files in CI.
- **Choose Excalidraw (including Excalidraw via MCP)** when agents and humans should keep editing a shared, freehand whiteboard canvas together.
- **Choose PlantUML, D2, or LikeC4** when your team maintains diagrams as plain-text DSL in Git CI pipelines (D2 v0.9.0+ bundles open-source TALA alongside dagre/ELK) or maintains a dedicated C4 architecture-as-code model across a repository.
- **Choose [Diagram Design](https://github.com/cathrynlavery/diagram-design) or [Fireworks Tech Graph](https://github.com/yizhiyanhua-ai/fireworks-tech-graph)** for brand-matched editorial graphics across 50+ visual templates or styled technical SVGs/looping GIFs with Draw.io/Excalidraw interchange; choose **Graphify** when your primary goal is a persistent queryable AST knowledge graph to shrink cross-session agent context.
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

Open the [checked workflow](cases/mermaid-migration.workflow.html) beside its [workflow JSON](cases/mermaid-migration.workflow.json). Match the three subgraphs to lanes by name. The redraw preserves 12 nodes, 15 directed edges and all 8 branch labels across 3 decisions. Follow `Incomplete` back through `proof` to `review`, then follow `Retryable` through `wait` to `pay`. Check that `Final` reaches cancellation without another charge.

The [Mermaid input guide](agent-diagrams.html#mermaid-input) explains how to request a semantic redraw. This is not a lossless converter. Mermaid `classDef` styles, `click` callbacks and host-specific layout settings do not carry over. The JSON passed `finalize --quality showcase` including validation, delivery, artifact checks and a real browser check. The order owner still needs to verify the retry policy.

### 3. Answer a multi-part question on one page (Explainer)

When one diagram still leaves readers asking "why?", an `.archify.md` one-page explainer leads with the conclusion first and explains each sub-question side by side with prose, tables, charts, code, and interactive diagrams — lighting up the exact part of the diagram each step refers to. Readers can switch among **four visual styles**, toggle light/dark mode, export long images or PDF, and trigger panel-scoped follow-up questions. Explore recorded examples: the [P99 tail-latency explainer](cases/explainer/p99-tail-latency.html) and the [first TLS visit explainer](cases/explainer/tls-first-visit.html).

### 4. Map, diagnose, and walk through a real codebase with pinned source evidence

When understanding software matters, ask the agent to trace a concrete request or module at a specific revision and attach source file paths cleanly to diagram nodes. See the [MCO runtime case](cases/mco-runtime.html) and its [MCO architecture artifact](cases/mco-runtime.architecture.html), plus the [repository evidence checklist](agent-diagrams.html#repository-evidence). Use `draft` to collect committed excerpts, then `build` to turn the reviewed evidence and diagram patch into a checked artifact.

**Architecture Diagnosis** maps dependencies locally and ranks static findings for JS/TS, Python, Java, Kotlin, Go, Rust and C/C++. Kotlin supports extraction, complexity and lexical calls. Link overview nodes to detail diagrams with drilldowns, or use **Story** to export a 1080p walkthrough (60 fps by default, `story video` accepts `--fps 1..120`) or editable PowerPoint slides (`story pptx`). With approval, attach light and dark SVGs to a **GitHub PR** or one theme per view to a **GitLab MR**.

<span id="limits" class="section-anchor" aria-hidden="true"></span>

## What to check before choosing Archify

- Do you have a coding agent environment (such as Claude Code, Codex, Cursor, OpenCode, or GitHub Copilot) with file access and Node.js?
- Do you want clean layout, **10 diagram types** or **4-style synced Explainers** without writing diagram DSL by hand?
- Will readers benefit from click-to-focus exploration, themes, clean presentation export, or an extensible HTML deliverable?
- Are you comfortable delivering a self-contained `.html` file (plus JSON/Markdown source) rather than an inline Markdown code fence?

If you strictly need an inline Markdown code block for a small flow, Mermaid remains the lightest tool. Whenever you want speed, visual polish, and rich interactivity to explain anything clearly — in work or everyday life — Archify is built for the job.

Next steps: read the four-tool [Git architecture review comparison on a real PR](cases/git-architecture-review.html), pick from all 10 types in the [scenario guide](guide.html), learn the authoring loop in the [agent diagramming guide](agent-diagrams.html), or head to [Start](start.html) to install the Skill.
