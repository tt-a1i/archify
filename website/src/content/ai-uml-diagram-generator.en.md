# AI UML diagram generator for developers

Use **Archify** with a coding agent to draw a class diagram, trace a sequence or show how a state changes. Start with one question about the code. The agent writes typed JSON and Archify renders it as interactive HTML. Archify is free and open source under **Apache-2.0**.

<span id="verdict" class="section-anchor" aria-hidden="true"></span>

## When to choose PlantUML

Keep [PlantUML](plantuml-alternative.html) for an existing `.puml` library or a UML 2.5 project that calls for dedicated [activity, use-case or timing diagrams](https://plantuml.com/). Archify supports a subset of modeling tasks. A component view in Archify shows dependencies without promising every UML port or interface symbol.

<span id="types" class="section-anchor" aria-hidden="true"></span>

## Match the question to a native diagram type

| Requested view | Archify type | Ask about an order service | Check in the source |
| --- | --- | --- | --- |
| Class diagram | `class` | Which classes implement the payment interface? | Members and inheritance declarations |
| Sequence diagram | `sequence` | Does the client get a response before the queue accepts the order? | Message order and awaited calls |
| State diagram | `lifecycle` | Can a cancelled order become paid? | Transition guards and terminal states |
| Component diagram | `architecture` | Which service owns the ledger? | Module boundaries and calls between services |
| Entity relationship diagram (ERD) | `erd` | Can one payment cover several orders? | Foreign keys, uniqueness and cardinality |

An ERD describes a data model and sits outside the UML catalog. Use [the ER diagram guide](ai-er-diagram-generator.html) for schema design.

<span id="benchmark" class="section-anchor" aria-hidden="true"></span>

## Five renderers on 12 tasks

The [Docker report](https://github.com/tt-a1i/archify/blob/main/benchmarks/cross-tool/results/report.json) at `2026-12-23T13:28:22.468Z` records **60 real runs** across **12 tasks**. The measured Archify build was **3.4.1-dev.1**. The feature guide uses **v3.5.0**. Each tool passed all 12 tasks. Times and defect counts are means per SVG. The last column is the minimum projected desktop font size.

| Tool | Render (ms) | Crossings | Text overlaps | Clips | Min font (px) |
| --- | --- | --- | --- | --- | --- |
| Archify 3.4.1-dev.1 | 570.17 | 0.17 | 0 | 0 | 7.32 |
| PlantUML 1.2025.0 | 543.95 | 0.00 | 0.08 | 0.08 | 7.13 |
| Mermaid CLI 11.4.2 | 1936.75 | 0.33 | 0 | 0.5 | 5.98 |
| D2 v0.6.9 | 99.02 | 0.33 | 0.33 | 0 | 5.88 |
| Graphviz dot 2.43.0 | 13.42 | 0.58 | 1.25 | 0 | 8.09 |

**PlantUML** averaged **0.00 crossings**. **Graphviz** rendered fastest, though its sequence cases use ordered edges without lifelines. **Archify** recorded zero text overlaps and clips. The overlap check cannot assess Mermaid HTML labels inside `foreignObject`.

These are [mixed rendering tasks](benchmark.html), including `oauth2-pkce-sequence`, `rate-limiter-state` and `saas-tenancy-erd`. The suite has no class diagram task and does not score AI accuracy or UML conformance.

<span id="workflow" class="section-anchor" aria-hidden="true"></span>

## Generate two views of a payment failure

[Install Archify](start.html) and give Claude Code, Codex or Cursor a narrow request. For private code, `code-analysis prepare` runs locally with zero uploads. A coding agent may send source excerpts to its configured model during authoring.

> Draw a sequence diagram of a payment timeout and a separate lifecycle diagram for the order. Cite the handler for each transition. If the retry policy is missing, mark it unknown. Save both JSON sources and standalone HTML files.

Check the timeout message against the state change. If the code queues a retry, the diagram should not mark the order as failed until the final attempt.

<span id="editing" class="section-anchor" aria-hidden="true"></span>

## Preview Mermaid input and edit the HTML

The [Mermaid editor](mermaid-editor.html) accepts `flowchart`, `sequenceDiagram` (at least 2 participants and one message, `Note` omitted) and `stateDiagram-v2`. Use the full Skill for native class diagrams and ERDs.

In standalone HTML, press **Shift+E** for offline Direct Edit. The 7 `movable` families are architecture, workflow, dataflow, lifecycle, erd, class and tree. The 3 `labels`-only families are sequence, timeline and waterfall. The Viewer restores browser drafts from `localStorage` when available, and pressing **Save** (`Ctrl`/`⌘` + `S`) before **Done** persists the edited standalone HTML directly.

Export `.excalidraw` from the Viewer or use `archify export-excalidraw`. Editable Story `.pptx` export is CLI-only via `archify story pptx`.
