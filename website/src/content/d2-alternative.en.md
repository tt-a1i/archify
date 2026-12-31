# Archify vs D2: Benchmark Results & AI Agent Trade-offs

**Short answer — should you choose Archify (`tt-a1i/archify`, `Apache-2.0`) or D2 (`v0.6.9`) for architecture diagrams?** Choose **D2** when you hand-author concise declarative diagram-as-code files and prioritize fast CLI renders (`99.02 ms` mean, `26.5 KiB` mean SVG in our pinned Docker run). Choose **Archify** when an AI coding agent generates diagrams from prompts or repositories and reviewers need **higher canvas efficiency (`0.77` vs `0.51`)**, **larger projected text on complex workflows (`8.13 px` vs `5.88 px` at `1440×900`)**, **0 text overlaps**, **interactive offline HTML with `Shift+E` Direct Edit**, **`.excalidraw` & CLI `.pptx` exports**, and **local 8-language Code Analysis**.

<span id="verdict" class="section-anchor" aria-hidden="true"></span>

## Quick verdict: fast declarative DSL vs AI-ready interactive HTML

- **Choose Archify** for AI-assisted system design, source-cited repository maps, stakeholder walkthroughs, and dense multi-lane diagrams where **text legibility**, **canvas utilization**, **offline `Shift+E` tuning**, and **browser-based exploration** (Search, Reach, Route) matter more than raw binary startup time.
- **Choose D2** for human-authored `.d2` files committed alongside Markdown docs when you want a fast standalone Go CLI, compact raw SVGs without embedded fonts, and a clean declarative syntax.
- **Honest baseline numbers:** In our 2026-12-23 pinned Docker run across 12 equivalent tasks (`benchmarks/cross-tool/results/report.json`), **D2 is 5.8× faster (`99.02 ms` vs `570.17 ms`) and 7.7× smaller (`26.5 KiB` vs `203.4 KiB` with embedded fonts & licenses)**, while **Archify delivers higher strict zero-defect rate (`10/12` vs `9/12`), fewer crossings (`2` vs `4`), zero text overlaps (`0` vs `4`), and 51% better canvas utilization (`0.77` vs `0.51`)**.

<span id="benchmark" class="section-anchor" aria-hidden="true"></span>

## Real 5-tool Docker benchmark: Archify vs D2 (`v0.6.9`)

All figures below come directly from `benchmarks/cross-tool/results/report.json` (`2026-12-23T13:28:22.468Z`, `equivalencePassed: 12/12`, `archify 3.4.1-dev.1` vs `d2 v0.6.9`). See the full 5-engine matrix on [`/benchmark`](benchmark.html).

| Metric (12 equivalent tasks) | Archify (`3.4.1-dev.1`) | D2 (`v0.6.9`) | Practical takeaway |
| --- | --- | --- | --- |
| **Mean render time** | `570.17 ms` | **`99.02 ms`** | D2 wins CLI speed (~5.8× faster) |
| **Mean SVG size** | `203.4 KiB` (`208,260 B`) | **`26.5 KiB`** (`27,109 B`) | D2 SVGs omit embedded fonts & license notices |
| **Strict zero-defect tasks** | **`10 / 12`** | `9 / 12` | Counting crossings, overlaps, clips & `<foreignObject>` |
| **Total edge crossings** | **`2`** (both pinned `dataflow`) | `4` | Archify has half as many crossings |
| **Total text overlaps** | **`0`** | `4` | Archify checks label clearance automatically |
| **Total clips / `<foreignObject>`** | **`0 / 0`** | `0 / 0` | Both emit clean pure-SVG text without blind spots |
| **Mean canvas utilization** | **`0.77`** | `0.51` | D2 leaves nearly half the canvas empty |
| **Min projected text @ `1440×900`** | **`7.32 px`** | `5.88 px` | D2 shrinks hardest on wide workflows |
| **Mean projected text @ `1440×900`** | **`10.00 px`** | `8.88 px` | Archify stays easier to scan on desktop |

<span id="wide-canvas-tradeoff" class="section-anchor" aria-hidden="true"></span>

## Where D2 struggles: wide-ribbon aspect ratios & shrinking text

Looking past averages reveals why D2 diagrams can feel cramped on complex engineering flows:

- **`checkout-retry-loop` (12 nodes, 15 edges):** D2 `v0.6.9` outputs a **`3483×535` ribbon (aspect ratio `6.51:1`)**. Fitted onto a `1440×900` desktop screen, every `16 px` label scales down to **`5.88 px`** — and **`5.29 px`** on a `1280×720` laptop — while producing **2 proper edge crossings**. Archify outputs `1181×528` (`2.24:1`), keeping minimum projected text at **`8.13 px` (`1440×900`) / `7.32 px` (`1280×720`)** with **0 crossings and 0 overlaps**.
- **`cicd-release-delivery` (8 nodes, 9 edges):** D2 outputs **`2827×327` (`8.65:1`)** with **`0.357` canvas utilization** (nearly two-thirds whitespace) and `7.24 px` projected text at `1440×900`. Archify outputs `1247×528` (`2.36:1`) with **`0.732` canvas utilization**.

<span id="feature-comparison" class="section-anchor" aria-hidden="true"></span>

## Beyond static SVG: AI workflows, editing & exports

| Capability | Archify (`tt-a1i/archify`, `Apache-2.0`) | D2 (`v0.6.9`) |
| --- | --- | --- |
| **Primary authoring model** | AI coding agent Skill (typed JSON) + deterministic compiler | Hand-authored `.d2` DSL (also usable via LLM) |
| **Post-generation manual editing** | Offline **`Shift+E` Direct Edit** (7 `movable`, 3 `labels`) + browser-only `.patch.json` export | Edit `.d2` text and re-run CLI |
| **Interactive offline HTML** | Built-in Search, Focus, Reach, Route, Legend filters, pan/zoom | Static SVG (or interactive viewer via external tooling) |
| **Visual presets** | 8 SVG presets (4 engineering + 4 hand-drawn) | Themes & layout engines (dagre/ELK/TALA) |
| **Excalidraw & `.pptx` export** | Native **`.excalidraw`** (Viewer + CLI) + **CLI-only `.pptx`** (`archify story pptx`) | No native `.excalidraw` or Story `.pptx` |
| **Code analysis & PR CI** | 8-language local static analysis (incl. Kotlin) + `archify-action` (`ts`, `py`, `java`, `kotlin`) | None native |
| **Zero-install web preview** | Client-side [`/mermaid-editor`](mermaid-editor.html) | D2 Playground (online) |

*(Privacy boundary: Archify's static Code Analysis runs locally with zero Archify cloud backend; when using an AI agent, prompts sent to that model follow your configured provider's privacy policy.)*

<span id="when-d2-wins" class="section-anchor" aria-hidden="true"></span>

## Where D2 genuinely still wins

Pick **D2** over Archify when:

- **Speed and tiny SVG size are your #1 constraint:** `99.02 ms` mean render time and `26.5 KiB` SVGs make D2 hard to beat inside tight doc-build pipelines where offline font embedding is undesirable. *(Archify's `203.4 KiB` mean SVG includes embedded fonts and full open-source license notices for cross-platform consistency.)*
- **You prefer writing concise diagrams by hand:** D2's human-readable DSL (`a -> b: label`) is shorter and more pleasant to type manually than structured JSON.
- **You already standardize on `.d2` in Markdown repositories:** Existing D2 docs, themes, and CI scripts work smoothly without switching formats.

<span id="workflow" class="section-anchor" aria-hidden="true"></span>

## Try Archify alongside D2

Install official `archify` and companion `archify-pr` (`Apache-2.0`) from `https://archify.si`:

```bash
npx -y skills@latest add https://archify.si --skill archify --skill archify-pr --agent <agent> --global --copy --yes
```

> Recreate this architecture flow with Archify as a validated standalone interactive HTML file. Keep aspect ratio readable on `1280×720` and `1440×900` screens, verify zero overlaps with real-browser checks, and note that `.excalidraw` exports from the Viewer or CLI while `.pptx` Story decks are CLI-only (`archify story pptx`).

More comparisons: [5-tool Docker benchmark](benchmark.html), [Mermaid alternative](mermaid-alternative.html), [PlantUML alternative](plantuml-alternative.html), [diagram-design alternative](diagram-design-alternative.html), [draw.io alternative](drawio-alternative.html), [Excalidraw alternative](excalidraw-alternative.html), or [Compare overview](compare.html).
