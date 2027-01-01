# AI Sequence Diagram Generator for Coding Agents (Benchmark & Honest Limits)

**Short answer — which AI sequence diagram generator should coding agents use when diagrams must stay clean, offline-interactive, and zero-overlap?** In our pinned 5-tool Docker benchmark (`report.json`, `2026-12-23`, `origin/dev@f014257c4`), **Archify (`Apache-2.0`)** passed **12/12** tasks with **0 overlaps, 0 clips, and 0 unmeasured `<foreignObject>` HTML labels**, rendering **`oauth2-pkce-sequence` in `326.19 ms`** and **`redis-cache-aside` in `334.16 ms`** (**5.6× faster than Mermaid CLI**). **Honest trade-offs:** sequence diagrams stay in **`labels` mode** during offline `Shift+E` Direct Edit (columns locked), **Mermaid** wins on native GitHub Markdown rendering, **PlantUML** achieves **0 crossings across all 12 tasks** (Archify has 2 on `dataflow` tasks), and **D2/Graphviz** are faster raw renderers.

<span id="verdict" class="section-anchor" aria-hidden="true"></span>

## Quick verdict: pick the right sequence diagram engine

- **Choose Archify** when an AI coding agent (**Claude Code**, **Codex**, or **Cursor**) generates time-ordered API/auth flows that reviewers explore offline — click-to-focus lifelines, message step tracing, light/dark themes, 8 SVG presets (4 hand-drawn), `.excalidraw` export, and CLI-only `.pptx` decks (`archify story pptx`).
- **Choose Mermaid (`sequenceDiagram`)** when the diagram is compact and must render **natively inline inside GitHub, GitLab, or Notion Markdown** without exporting a separate HTML file.
- **Choose PlantUML** when your team relies on established UML sequence notation across enterprise wikis/IDE plugins — it achieved **`0` crossings across all 12 benchmark tasks** (with `1` overlap and `1` clip on non-sequence tasks) and compact `9.3 KB` avg SVGs.
- **Try Archify's sequence renderer live (zero install):** Paste a supported Mermaid `sequenceDiagram` (at least two participants and one message; single-participant self-calls return `EMPTY_SEQUENCE` and `Note` annotations are omitted with a warning) into [`/mermaid-editor`](mermaid-editor.html#supported-mermaid-syntax-in-the-browser) — 100% client-side, zero upload, powered by Archify's native engine. See [supported Mermaid syntax](mermaid-editor.html#supported-mermaid-syntax-in-the-browser).

<span id="sequence-benchmark" class="section-anchor" aria-hidden="true"></span>

## Measured 5-tool Docker benchmark: `oauth2-pkce-sequence` & `redis-cache-aside`

All figures below come straight from our captured Docker benchmark artifact (`benchmarks/cross-tool/results/report.json`, generated `2026-12-23`, Node `v22.14.0`, pinned `origin/dev@f014257c4`). On both compact sequence tasks, all five tools achieved **0 crossings, 0 text overlaps, 0 clips, and 0 unmeasured `<foreignObject>` HTML labels** — so the real differentiators are **render speed, SVG aspect ratio, projected font size, SVG weight, and lifeline parity**:

### `oauth2-pkce-sequence` (medium · 5 participants / 10 messages)

| Tool | Render (ms) | SVG size | ViewBox | Crossings / Overlaps / Clips | Min font @1440×900 | Min font @1280×720 | Parity note |
| --- | ---: | ---: | --- | --- | ---: | ---: | --- |
| **Archify** (`3.4.1-dev.1`) | **326.19** | 195.4 KB | `1080×620` | 0 / 0 / 0 | 8.13 px | 6.68 px | `full` (widescreen) |
| **Mermaid CLI** (`11.4.2`) | 1831.95 | 27.9 KB | `1058×621` | 0 / 0 / 0 | 18.55 px | 15.25 px | `full` |
| **D2** (`v0.6.9`) | 44.4 | 25.3 KB | `1055×1228` | 0 / 0 / 0 | 9.38 px | 7.71 px | `full` (tall portrait) |
| **Graphviz** (`dot 2.43.0`) | 14.52 | 7.8 KB | `611×219.31` | 0 / 0 / 0 | 20.95 px | 18.85 px | `topology-ordered-edges-no-lifelines` |
| **PlantUML** (`1.2025.0`) | 550.58 | 8.8 KB | `615×454` | 0 / 0 / 0 | 20.62 px | 16.95 px | `full` |

### `redis-cache-aside` (easy · 4 participants / 9 messages)

| Tool | Render (ms) | SVG size | ViewBox | Crossings / Overlaps / Clips | Min font @1440×900 | Min font @1280×720 | Parity note |
| --- | ---: | ---: | --- | --- | ---: | ---: | --- |
| **Archify** (`3.4.1-dev.1`) | **334.16** | 193.7 KB | `1080×620` | 0 / 0 / 0 | 8.13 px | 6.68 px | `full` (widescreen) |
| **Mermaid CLI** (`11.4.2`) | 1877.33 | 26.6 KB | `850×569` | 0 / 0 / 0 | 20.25 px | 16.65 px | `full` |
| **D2** (`v0.6.9`) | 43.59 | 25.5 KB | `805×1138` | 0 / 0 / 0 | 10.12 px | 8.32 px | `full` (tall portrait) |
| **Graphviz** (`dot 2.43.0`) | 12.22 | 6.4 KB | `538×176` | 0 / 0 / 0 | 23.79 px | 21.41 px | `topology-ordered-edges-no-lifelines` |
| **PlantUML** (`1.2025.0`) | 493.7 | 7.5 KB | `409×422` | 0 / 0 / 0 | 22.18 px | 18.24 px | `full` |

### Why full 12-task context matters (zero cherry-picking)

| Tool | Avg render (ms) | Avg SVG | Total crossings (12 tasks) | Total overlaps | Total clips | Unmeasured `foreignObject` |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| **Archify** | 570.17 | 203.4 KB | 2 (`dataflow`: `kafka-retry-dlq`, `rag-pipeline`) | **0** | **0** | **0** |
| **Mermaid CLI** | 1936.75 | 30.2 KB | 4 | **0** | 6 | 129 (non-sequence tasks) |
| **D2** | 99.02 | 26.5 KB | 4 | 4 | **0** | **0** |
| **Graphviz** | **13.42** | **8.2 KB** | 7 | 15 | **0** | **0** |
| **PlantUML** | 543.95 | 9.3 KB | **0** | 1 | 1 | **0** |

*Takeaways:* On compact sequence diagrams, **Archify** beats **Mermaid CLI** by **~5.6×** in wall-clock CLI time (`~330 ms` vs `~1855 ms`, because Mermaid boots headless Chromium) and avoids D2's tall portrait aspect ratios (`1055×1228`, `805×1138`), **but** honestly trails Mermaid/PlantUML on raw SVG byte size (`~195 KB` due to embedded fonts) and minimum projected sublabel font size (`8.13 px` vs `18.55–22.18 px`). Notice also that Graphviz's `sequence` output omits lifelines (`topology-ordered-edges-no-lifelines`).

Full per-task matrix & methodology limits: [5-Tool Geometric Benchmark](benchmark.html).

<span id="comparison" class="section-anchor" aria-hidden="true"></span>

## Where each sequence diagram tool genuinely wins

| Need | Better fit | Reason |
| --- | --- | --- |
| Inline sequence diagram directly inside GitHub/GitLab/Notion Markdown | **Mermaid (`sequenceDiagram`)** | Zero build step, native host rendering, and large readable labels on small diagrams |
| Lowest crossings across mixed enterprise UML suites | **PlantUML** | **0 crossings across all 12 benchmark tasks**, `9.3 KB` avg SVGs, decades of UML sequence macros |
| Fastest declarative CLI throughput | **D2** (`43.59–44.4 ms`) or **Graphviz** (`12.22–14.52 ms`, no lifelines) | Tiny native binaries with zero Node/JVM/Chromium startup cost |
| Interactive HTML review, widescreen layout, `.excalidraw` / CLI `.pptx` handoff & coding-agent workflows | **Archify (`Apache-2.0`)** | Standalone offline HTML, click-to-focus lifelines, 8 presets (4 hand-drawn), zero overlaps/clips across all 12 tasks, plus `/mermaid-editor` live preview |

<span id="edit-and-limits" class="section-anchor" aria-hidden="true"></span>

## Honest editability & export limits for sequence diagrams

- **Direct Edit stays in `labels` mode (by design):** When you press **`Shift+E`** inside an Archify sequence diagram, you can edit **labels and inline styles** while keeping lifeline column geometry and vertical message order locked. *(The 7 `movable` families with free node dragging are `architecture`, `workflow`, `dataflow`, `lifecycle`, `erd`, `class`, and `tree`; `sequence`, `timeline`, and `waterfall` intentionally stay in `labels` mode.)*
- **Save HTML & browser drafts (`v3.5.0`):** Each edit commit attempts to save a `localStorage` draft when browser storage is writable (silent no-op if blocked or full), and **Done** closes the editor without overwriting disk files. Press **Save** (`Ctrl`/`⌘` + `S`) before clicking **Done** to persist the edited standalone HTML directly (distinct from CLI `archify build --patch`, which writes `candidate.json` into a new build directory).
- **Exports:** Export native **`.excalidraw`** from the Viewer **Export** menu or `archify export-excalidraw`. Editable PowerPoint (`.pptx`) Story decks are **CLI-only** (`archify story pptx` — not in the Viewer menu).
- **Privacy boundary:** Rendering, viewing, and `/mermaid-editor` run 100% locally with zero upload. *(Optional coding-agent authoring calls whichever LLM provider you configure — use local Ollama or vLLM for private repos.)*

<span id="live-examples" class="section-anchor" aria-hidden="true"></span>

## Live sequence examples, `/mermaid-editor` & copyable prompt

Explore validated offline sequence artifacts right now:

- **Zero-install browser editor:** Paste a supported Mermaid `sequenceDiagram` (requires `>= 2` participants and `>= 1` message; self-calls on a single participant fail with `EMPTY_SEQUENCE`, and `Note` annotations are omitted with a warning) into [`/mermaid-editor`](mermaid-editor.html#supported-mermaid-syntax-in-the-browser) — live Archify native engine, 8 presets, SVG & `.excalidraw` download. Check the [supported syntax reference](mermaid-editor.html#supported-mermaid-syntax-in-the-browser) before converting complex UML blocks.
- **Gallery sequence examples:** [Cache miss request (`cache-miss.sequence.html`)](gallery/artifacts/cache-miss.sequence.html) · [Async job roundtrip (`async-job-roundtrip.sequence.html`)](gallery/artifacts/async-job-roundtrip.sequence.html)
- **Everyday negotiation sequence:** [Apartment renting walkthrough (`renting.sequence.html`)](cases/life/renting.sequence.html)

### Copyable prompt for Claude Code, Codex, or Cursor

> Use Archify to generate an interactive `sequence` diagram for [OAuth2 PKCE / cache-aside / webhook retry] with explicit participants, return arrows, and failure branches. Do not invent undocumented retries or timeouts. Run `finalize` with real-browser checks and save both the typed JSON and standalone HTML. Remind reviewers that offline `Shift+E` Direct Edit runs in `labels` mode for sequence diagrams (keeping lifeline columns aligned).

Next steps: read [Mermaid Alternative](mermaid-alternative.html), inspect the full [5-Tool Benchmark](benchmark.html), browse [21+ architecture diagram examples](architecture-diagram-examples.html), or set up Archify in [Cursor](cursor-diagrams.html) or [Claude Code & Codex](claude-code-codex-diagrams.html).
