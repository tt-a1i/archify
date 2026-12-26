# AI ER Diagram Generator: Local-First Schema Maps & 5-Tool Benchmark

**Short answer — which AI ER diagram generator keeps multi-table database schemas readable without overlaps or cloud uploads?** On `saas-tenancy-erd` (`6` entities, `6` relationships) in our pinned 2026-12-23 Docker benchmark (`report.json`, `origin/dev@f014257c4`), **Archify (`tt-a1i/archify`, `Apache-2.0`)** was the **only engine out of 5** to achieve **0 edge crossings, 0 text overlaps, 0 clips, and 0 unmeasured `<foreignObject>` HTML labels** (`359.92 ms`, **5.4× faster than Mermaid CLI**). Run it **100% locally** on private SQL/Prisma/ORM schemas, fine-tune table positions offline with **`Shift+E` Direct Edit**, and export native **`.excalidraw`**.

<span id="verdict" class="section-anchor" aria-hidden="true"></span>

## Quick verdict: clean, private ER diagrams from AI coding agents

- **Choose Archify (`Apache-2.0`)** for private SQL migrations, Prisma schemas, Drizzle models, or multi-tenant ERD specs where **zero cloud upload**, **zero overlapping relationship lines**, **offline `Shift+E` table dragging**, and **`.excalidraw` export** matter most.
- **Choose Mermaid `erDiagram`** when a compact 3–4 table schema must live directly inside a GitHub README or Pull Request Markdown block.
- **Choose PlantUML** when you already maintain `.puml` database docs in a JVM pipeline and need tiny `14.1 KB` SVGs (note `1` clip in our benchmark).
- **Honest `origin/main` note:** Our hosted browser [`/mermaid-editor`](mermaid-editor.html) on `main` (`v3.4.0`) currently converts **`flowchart`/`graph`, `sequenceDiagram`, and `stateDiagram-v2`** — use the full **`archify` Skill** in Claude Code, Codex, or Cursor to author native `erd` diagrams today.

<span id="benchmark" class="section-anchor" aria-hidden="true"></span>

## Real 5-tool benchmark on `saas-tenancy-erd` (2026-12-23)

All measurements come directly from `benchmarks/cross-tool/results/report.json` (`6` entities, `6` relationships, `equivalencePassed: 12/12`):

| Engine | Render (ms) | SVG (KB) | `viewBox` | Crossings | Text overlaps | Clips | `<foreignObject>` | Min font @ `1440×900` | Canvas util |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **Archify (`3.4.1-dev.1`)** | `359.92` | `219.3` | `976×354` | **`0`** | **`0`** | **`0`** | **`0`** | `11.8 px` | **`0.825`** |
| Mermaid CLI (`11.4.2`) | `1929.71` | `86.6` | `1144.57×773.75` | `1` | `0` | `0` | **`55`** | `13.03 px` | `0.966` |
| D2 (`v0.6.9`) | `88.05` | `32.5` | `1354×795` | `1` | **`4`** | `0` | `0` | `14.49 px` | `0.635` |
| Graphviz (`dot 2.43.0`) | `12.64` | `8.8` | `1044×220.5` | `1` | **`12`** | `0` | `0` | `12.26 px` | `0.952` |
| PlantUML (`1.2025.0`) | `571.09` | `14.1` | `518×537` | **`0`** | **`0`** | **`1`** | `0` | **`17.43 px`** | `0.95` |

*Key takeaway:* Every other engine introduced at least one defect on `saas-tenancy-erd` — **D2 (`4` overlaps, `1` crossing)**, **Graphviz (`12` overlaps, `1` crossing)**, **Mermaid CLI (`1` crossing, `55` unmeasured `<foreignObject>` labels, `5.4×` slower)**, and **PlantUML (`1` clip)**. **Archify** honestly produces the largest SVG (`219.3 KB` because it embeds fonts & license notices) and smaller min projected text (`11.8 px` vs PlantUML's `17.43 px`), but delivers the **only `0 / 0 / 0 / 0` ER diagram** across all five tools.

<span id="features" class="section-anchor" aria-hidden="true"></span>

## Built for real database reviews (not toy boxes)

- **Keys, attributes & cardinality**: typed `erd` JSON captures primary keys (`PK`), foreign keys (`FK`), field types, and relationship cardinality (`1:1`, `1:N`, `M:N`) deterministically.
- **Interactive offline exploration**: click any table to focus connected foreign keys, trace upstream/downstream references, or search column names inside one zero-dependency HTML file.
- **Offline `Shift+E` Direct Edit (`movable` mode)**: `erd` is one of the **7 `movable` types** — drag entity tables with magnetic alignment guides, restore browser-local drafts (`localStorage`), and export `.patch.json` overrides (without overwriting source files).
- **Private schema hygiene**: Archify has **no cloud backend or upload API**. Rendering and browser checks run locally; when invoking an AI agent to read SQL/Prisma files, prompts follow your configured model provider's privacy policy (or stay local via Ollama/vLLM).

<span id="comparison" class="section-anchor" aria-hidden="true"></span>

## Archify vs Mermaid `erDiagram`, D2, PlantUML & dbdiagram.io

| Dimension | Archify `v3.4.0` (`Apache-2.0`) | Mermaid `erDiagram` | D2 (`v0.6.9`) | PlantUML | dbdiagram.io |
| --- | --- | --- | --- | --- | --- |
| **Defects on `saas-tenancy-erd`** | **`0 / 0 / 0 / 0`** (`3.4.1-dev.1` run) | `1` cross / `55` `fo` | `1` cross / `4` ov | `1` clip | Not in Docker run |
| **Authoring input** | Plain English, SQL, Prisma, ORM via Agent | Hand-written text | `.d2` `sql_table` | `.puml` entity DSL | DBML web editor |
| **Zero-upload local rendering** | **Yes** | Yes (CLI) | Yes (CLI) | Yes (JVM CLI) | Cloud-first SaaS |
| **Offline `Shift+E` drag & align** | **Yes** (`movable`) | No | No | No | Web canvas drag (10 free diagrams; Pro/Team for higher limits) |
| **`.excalidraw` export** | **Yes** (Viewer + CLI, keeps ERD markers) | No | No | No | No |

<span id="workflow" class="section-anchor" aria-hidden="true"></span>

## Generate an ER diagram from SQL or Prisma

Install official `archify` and companion `archify-pr` (`Apache-2.0`) from `https://archify.si`:

```bash
npx -y skills@latest add https://archify.si --skill archify --skill archify-pr --agent <agent> --global --copy --yes
```

> Read `prisma/schema.prisma` (or `migrations/*.sql`) and generate an Archify `erd` diagram in standalone interactive HTML. Keep PK/FK fields, tenant isolation boundaries, and cardinality labels clear with zero overlaps, and verify in a real browser.

Explore more: [5-tool Docker benchmark](benchmark.html), [local & private codebase guide](local-offline-private-codebase.html), [AI flowchart generator](ai-flowchart-generator.html), [D2 alternative](d2-alternative.html), [PlantUML alternative](plantuml-alternative.html), or [18+ examples](architecture-diagram-examples.html).
