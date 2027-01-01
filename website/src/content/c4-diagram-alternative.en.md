# C4 Diagram Alternative: Archify vs Structurizr, LikeC4 & IcePanel

**Short answer — should you choose Archify (`tt-a1i/archify`, `Apache-2.0`) or a dedicated C4 tool (`Structurizr DSL`, `LikeC4`, `C4-PlantUML`, `IcePanel`)?** If your team maintains a formal **4-level C4 model** (Context → Container → Component → Code) with a single shared typed workspace, **Structurizr**, **LikeC4**, or **IcePanel** are the stronger choice — Archify does **not** ship a native C4 metamodel or automatic multi-level C4 zoom compiler. Choose **Archify** when AI coding agents generate **source-cited architecture maps on demand** directly from a repository, with **zero DSL to maintain**, **linked `drilldowns` HTML artifacts**, **offline `Shift+E` Direct Edit**, **8-language local Code Analysis**, and **`archify-action` PR drift checks**.

<span id="verdict" class="section-anchor" aria-hidden="true"></span>

## Quick verdict: maintained C4 model vs on-demand agent maps

- **Keep Structurizr DSL / LikeC4 / C4-PlantUML** when you govern an enterprise architecture registry where one `.dsl` or `.c4` source compiles multiple synchronized views (System Context, Container, Component, Deployment) in Git CI.
- **Keep IcePanel** when architects and product teams need a **hosted collaborative workspace** with cloud RBAC, versioned C4 objects, and live multi-user editing.
- **Choose Archify (`Apache-2.0`)** when nobody wants to hand-maintain C4 DSL files — you want Claude Code, Codex, or Cursor to turn a repository or design note into **validated, offline interactive HTML** with **pinned `file:line` evidence**, **`href`/`drilldowns` links** between overview and detail diagrams, **`.excalidraw` & CLI `.pptx` exports**, and **CI drift checks**.

<span id="comparison" class="section-anchor" aria-hidden="true"></span>

## Feature comparison: Archify vs C4 tools

| Dimension | Archify `v3.5.0` (`Apache-2.0`) | Structurizr DSL | LikeC4 | C4-PlantUML | IcePanel |
| --- | --- | --- | --- | --- | --- |
| **Native C4 4-level metamodel** | No (`architecture` + `drilldowns`) | **Yes** | **Yes** | Macros (no workspace model) | **Yes** |
| **Primary authoring model** | AI coding agent + typed JSON | Hand-written `.dsl` | Hand-written `.c4` DSL | PlantUML text macros | Cloud drag-and-drop GUI |
| **Local zero-upload static analysis** | **Yes** (8 langs incl. Kotlin) | None built in | None built in | None built in | Cloud workspace |
| **Runtime requirement** | **Node.js (no JVM)** | Java / JVM or CLI | Node.js | Java / JVM + Graphviz | SaaS browser |
| **Post-generation manual tuning** | Offline **`Shift+E` Direct Edit** (**Save** `Ctrl`/`⌘` + `S` HTML) | Edit DSL + re-render | Edit `.c4` + live preview | Edit `.puml` + re-render | Hosted live canvas |
| **Offline interactive HTML** | **Yes** (Search, Focus, Reach, Route) | Static export / Lite UI | Interactive web build | Static SVG / PNG | Hosted web app |
| **PR diff & CI drift guard** | **`archify-action`** (`ts`, `py`, `java`, `kotlin`) + GitLab MR | Custom CI / PR action | Custom CI build | Static image diff | SaaS sync |
| **`.excalidraw` & `.pptx` export** | **`.excalidraw`** + **CLI `.pptx`** | No | No | No | PNG / SVG / PDF |

*(Privacy boundary: Archify has no cloud backend; static Code Analysis runs locally offline. Prompts sent through an AI coding agent follow that provider's privacy policy.)*

<span id="benchmark" class="section-anchor" aria-hidden="true"></span>

## Measured architecture baselines (2026-12-23 Docker run)

Our 5-tool Docker benchmark (`benchmarks/cross-tool/results/report.json`, `origin/dev@f014257c4`) does **not** include Structurizr, LikeC4, or IcePanel directly — below are the **measured architecture-family tasks** comparing **Archify** against **Mermaid CLI**, **D2**, **Graphviz**, and **PlantUML** (the underlying engine for C4-PlantUML):

| Task (`architecture`) | Engine | Render (ms) | SVG (KB) | `viewBox` | Cross / Overlap / Clip / `foreignObject` | Min font @ `1440×900` | Canvas util |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `k8s-ingress-path` (`7n/7e`) | **Archify (`3.4.1-dev.1`)** | `737.79` | `201.5` | `789×408` | **0 / 0 / 0 / 0** | **`16.22 px`** | `0.764` |
| `k8s-ingress-path` (`7n/7e`) | Mermaid CLI (`11.4.2`) | `1903.75` | `20` | `1629.59×178` | 0 / 0 / 0 / **7** | `11 px` | `0.932` |
| `k8s-ingress-path` (`7n/7e`) | D2 (`v0.6.9`) | `84.61` | `24.7` | `2011×397` | 0 / 0 / 0 / 0 | `10.18 px` | `0.444` |
| `k8s-ingress-path` (`7n/7e`) | Graphviz (`2.43.0`) | `12.6` | `6.2` | `1118×98` | 0 / 0 / 0 / 0 | `11.45 px` | `0.912` |
| `k8s-ingress-path` (`7n/7e`) | PlantUML (`1.2025.0`) | `495.11` | `6.7` | `1314×180` | 0 / 0 / 0 / 0 | `12.66 px` | `0.873` |
| `microservice-incident-escalation` (`8n/10e`) | **Archify (`3.4.1-dev.1`)** | `1871.04` | `207.5` | `474×984` | **0 / 0 / 0 / 0** | `7.32 px` | `0.813` |
| `microservice-incident-escalation` (`8n/10e`) | Mermaid CLI (`11.4.2`) | `1936.18` | `25.2` | `2297.51×212.5` | **1** / 0 / **1** / **8** | `7.8 px` | `0.956` |
| `microservice-incident-escalation` (`8n/10e`) | D2 (`v0.6.9`) | `110.35` | `26.4` | `2970×423` | **1** / 0 / 0 / 0 | `6.9 px` | `0.486` |
| `microservice-incident-escalation` (`8n/10e`) | Graphviz (`2.43.0`) | `12.44` | `8.4` | `1583×114` | 0 / 0 / 0 / 0 | `8.09 px` | `0.929` |
| `microservice-incident-escalation` (`8n/10e`) | PlantUML (`1.2025.0`) | `539.35` | `9.1` | `1863×216` | 0 / 0 / 0 / 0 | `8.93 px` | `0.91` |

*Honest note:* On `microservice-incident-escalation`, Archify achieved **0/0/0/0** defects but took **`1871.04 ms`** and produced a narrow portrait canvas (`474×984`) with `7.32 px` min projected text — trailing PlantUML (`539.35 ms`, `9.1 KB`, `8.93 px`) and Graphviz (`12.44 ms`, `8.4 KB`, `8.09 px`) on raw speed and compactness.

<span id="drilldowns" class="section-anchor" aria-hidden="true"></span>

## How to model multi-level systems with Archify `drilldowns`

Instead of a single monolithic C4 DSL workspace, Archify approximates Context → Container → Component views using **linked standalone HTML artifacts**:

1. **Overview artifact (`system-context.architecture.html`)**: high-level actors, external systems, and trust boundaries, with each subsystem node setting `href` or `drilldowns` to a same-directory detail HTML file.
2. **Detail artifacts (`checkout-container.architecture.html`, `payments-component.architecture.html`)**: set `meta.parentHref` (or `?from=`) so reviewers jump back to the parent diagram in one click — fully offline, zero server required.
3. **Evidence & drift guard**: run `archify code-analysis prepare <repo> --out <dir>` locally to attach static dependency findings (8 languages incl. Kotlin), and wire **`archify-action`** in CI (`analysis-path: .`, `fail-on-drift`) for `ts`, `py`, `java`, and `kotlin`.

<span id="when-c4-wins" class="section-anchor" aria-hidden="true"></span>

## When Structurizr, LikeC4, or IcePanel still win

- **Strict C4 governance & single source of truth:** Pick **Structurizr DSL** or **LikeC4** when one typed model must enforce consistent element IDs across dozens of Context, Container, Component, and Deployment views.
- **Enterprise cloud collaboration:** Pick **IcePanel** when architects, PMs, and security reviewers need hosted multi-user editing, RBAC, and comment threads.
- **Existing PlantUML / JVM stacks:** Pick **C4-PlantUML** when teams already author `.puml` diagrams inside Confluence, AsciiDoc, or IntelliJ.

<span id="workflow" class="section-anchor" aria-hidden="true"></span>

## Try Archify for on-demand system maps

Install official `archify` and companion `archify-pr` (`Apache-2.0`) from `https://archify.si`:

```bash
npx -y skills@latest add https://archify.si --skill archify --skill archify-pr --agent <agent> --global --copy --yes
```

> Inspect this repository and build a two-level Archify architecture map: a high-level system overview linking via `drilldowns` to a detailed service diagram with `meta.parentHref` back-navigation. Attach pinned `file:line` source references and run real-browser checks.

Explore more: [codebase architecture diagram](codebase-architecture-diagram.html), [5-tool Docker benchmark](benchmark.html), [PlantUML alternative](plantuml-alternative.html), [D2 alternative](d2-alternative.html), [diagram-design alternative](diagram-design-alternative.html), [PR diff & CI drift](pr-diff-ci-drift.html), or [21+ architecture examples](architecture-diagram-examples.html).
