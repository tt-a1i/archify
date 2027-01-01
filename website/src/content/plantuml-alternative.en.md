# Archify vs PlantUML: No-JVM AI Diagrams & Benchmark

**Short answer — should you choose Archify (`tt-a1i/archify`, `Apache-2.0`) or PlantUML (`1.2025.0`)?** Keep **PlantUML** when your team writes UML text specs by hand, already runs Java/Graphviz IDE plugins, and wants ultra-small **`9.3 KiB` SVGs** with **0 edge crossings** (the **only** engine with zero crossings in our baseline 2026-12-23 Docker run). Choose **Archify** when an AI coding agent builds diagrams with **no JVM dependency**, and reviewers need **0 text overlaps / 0 clips**, **offline `Shift+E` Direct Edit**, **interactive HTML exploration**, **`.excalidraw` & CLI `.pptx` exports**, **8-language local Code Analysis**, and **PR drift CI (`archify-action`)**.

<span id="verdict" class="section-anchor" aria-hidden="true"></span>

## Quick verdict: mature UML/JVM engine vs modern no-JVM Agent Skill

- **Choose Archify** when you want Claude Code, Codex, or Cursor to emit **interactive single-file HTML** without installing Java or Graphviz, edit diagrams offline via **`Shift+E` Direct Edit**, link nodes straight to `file:line` source code, or export **`.excalidraw`**, **CLI `.pptx`**, and **1080p Story video**.
- **Choose PlantUML** when you already love PlantUML's text DSL and IDE extensions, author classic UML sequence/class/component specs by hand, and care most about compact `9.3 KiB` static SVGs and battle-tested zero-crossing routing.
- **Give credit where it's due:** In our pinned 2026-12-23 Docker run (`benchmarks/cross-tool/results/report.json`), **PlantUML (`1.2025.0`) was the only engine with `0` proper crossings across all 12 tasks** — and tied Archify at **`10/12` strict zero-defect tasks** (`1` overlap + `1` clip vs Archify's `2` pinned-grid `dataflow` crossings).

<span id="benchmark" class="section-anchor" aria-hidden="true"></span>

## Real 5-tool Docker benchmark: Archify vs PlantUML (`1.2025.0`)

All numbers below come directly from `benchmarks/cross-tool/results/report.json` (`2026-12-23T13:28:22.468Z`, `equivalencePassed: 12/12`, `archify 3.4.1-dev.1` vs `plantuml 1.2025.0`). See the complete 5-tool results on [`/benchmark`](benchmark.html).

| Metric (12 equivalent tasks) | Archify (`3.4.1-dev.1`) | PlantUML (`1.2025.0`) | Practical takeaway |
| --- | --- | --- | --- |
| **Mean render time** | `570.17 ms` | **`543.95 ms`** | Essentially tied in baseline Docker run |
| **Mean SVG size** | `203.4 KiB` (`208,260 B`) | **`9.3 KiB`** (`9,477 B`) | PlantUML omits embedded fonts & license text |
| **Strict zero-defect tasks** | `10 / 12` | `10 / 12` | Tied at the top of all 5 engines |
| **Total edge crossings** | `2` (both pinned `dataflow`) | **`0`** | PlantUML is the sole baseline 0-crossing winner |
| **Total text overlaps** | **`0`** | `1` (`rate-limiter-state`) | Archify has zero measured overlaps |
| **Total clips** | **`0`** | `1` (`saas-tenancy-erd`) | Archify has zero clipping defects |
| **`<foreignObject>` blind spots** | **`0`** | **`0`** | Both emit clean pure-SVG `<text>` |
| **Mean canvas utilization** | `0.77` | **`0.90`** | PlantUML packs tighter on average |
| **Min projected text @ `1440×900`** | **`7.32 px`** | `7.13 px` | Slightly higher floor on Archify |
| **Runtime dependency** | **Node.js (no JVM)** | Java / JVM (+ Graphviz for dot) | Archify is lighter for agent containers |

<span id="tradeoffs" class="section-anchor" aria-hidden="true"></span>

## Real-world trade-offs beyond geometry

Where PlantUML's classic design shows friction for AI-assisted teams:

- **Ultra-wide `cicd-release-delivery` layout:** PlantUML renders `cicd-release-delivery` at **`1836×137` (aspect ratio `13.40:1`)**, and `checkout-retry-loop` at **`2334×383` (`6.09:1`, `7.13 px` desktop font)**. Archify keeps those at `2.36:1` and `2.24:1` for comfortable slide and desktop review.
- **No post-generation direct manipulation:** Changing spacing or tweaking a label in PlantUML requires editing `.puml` directives (`skinparam`, hidden arrows) and re-running the JVM. Archify lets reviewers press **`Shift+E`** offline to tweak labels or drag nodes across the 7 `movable` families (`sequence`, `timeline`, and `waterfall` stay in `labels` mode) and press **Save** (`Ctrl`/`⌘` + `S`) before **Done** to persist the edited standalone HTML.
- **No source-code analysis or PR drift CI:** PlantUML renders descriptions you provide; Archify adds 8-language local static analysis (incl. Kotlin), clickable `file:line` citations, and `archify-action` (`ts`, `py`, `java`, `kotlin`) for PR diffs.

<span id="feature-comparison" class="section-anchor" aria-hidden="true"></span>

## Side-by-side feature comparison

| Dimension | Archify (`tt-a1i/archify`, `Apache-2.0`) | PlantUML (`1.2025.0`) |
| --- | --- | --- |
| **Primary workflow** | AI coding agent Skill (typed JSON) + interactive HTML | Text-based UML DSL rendered via JVM |
| **Offline post-generation edit** | **`Shift+E` Direct Edit** (7 `movable`, 3 `labels`) + **Save** (`Ctrl`/`⌘` + `S`) HTML | Edit `.puml` text & re-render |
| **Interactive viewer** | Search, Focus, Reach, Route, Legend filters, pan/zoom | Static SVG/PNG (external viewers needed) |
| **Visual presets** | 8 SVG presets (4 engineering + 4 hand-drawn) | `skinparam` / themes (hand-drawn `handwritten` option) |
| **Excalidraw & `.pptx` export** | Native **`.excalidraw`** (Viewer + CLI) + **CLI-only `.pptx`** (`archify story pptx`) | No native `.excalidraw` or Story `.pptx` |
| **Code analysis & PR drift CI** | 8-language local static analysis + `file:line` links + `archify-action` | None native |
| **No-install web preview** | Client-side [`/mermaid-editor`](mermaid-editor.html) | PlantUML Server / Web editor |

*(Privacy boundary: Archify's local static Code Analysis runs on your machine with zero Archify cloud backend. Prompts sent through a coding agent follow your configured model provider's privacy policy.)*

<span id="when-plantuml-wins" class="section-anchor" aria-hidden="true"></span>

## Where PlantUML genuinely still wins

Be honest before migrating an established PlantUML setup:

- **Zero-crossing graph layout:** On unconstrained topology specs, PlantUML's Graphviz/Smetana layout delivered the only **`0`-crossing** result across all 12 benchmark tasks.
- **Tiny `9.3 KiB` static SVGs:** No embedded WOFF2 fonts or license texts means PlantUML SVGs are ~22× smaller than Archify's self-contained baseline SVGs (`203.4 KiB`).
- **Decades of UML/C4 ecosystem plugins:** Native plugins across IntelliJ, VS Code, Confluence, AsciiDoc, and Sphinx — plus specialized UML notation (timing, use-case, deployment, ArchiMate) beyond Archify's 10 native types.

<span id="workflow" class="section-anchor" aria-hidden="true"></span>

## Copyable setup for AI coding agents

Install official `archify` and companion `archify-pr` (`Apache-2.0`) from `https://archify.si`:

```bash
npx -y skills@latest add https://archify.si --skill archify --skill archify-pr --agent <agent> --global --copy --yes
```

> Generate a standalone interactive HTML diagram for [service or OAuth/API flow] using Archify with zero JVM dependencies. Keep aspect ratio clean for desktop review, enable offline `Shift+E` Direct Edit, and remind reviewers that `.excalidraw` exports from the Viewer or CLI while `.pptx` Story decks are CLI-only (`archify story pptx`).

More comparisons: [5-tool Docker benchmark](benchmark.html), [AI sequence diagram guide](ai-sequence-diagram.html), [Mermaid alternative](mermaid-alternative.html), [D2 alternative](d2-alternative.html), [diagram-design alternative](diagram-design-alternative.html), [draw.io alternative](drawio-alternative.html), or [Compare overview](compare.html).
