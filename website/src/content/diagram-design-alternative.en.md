# Archify vs `diagram-design` for AI Coding Agents

**Short answer — should you install `tt-a1i/archify` or `cathrynlavery/diagram-design` for Claude Code, Codex, and Cursor?** Pick **Archify (`tt-a1i/archify`, `Apache-2.0`)** when you need **deterministic typed JSON layouts with automated browser geometry checks**, **offline `Shift+E` Direct Edit** after generation, **`.excalidraw` and CLI `.pptx` (`archify story pptx`) exports**, **10 bundled Viewer locales**, **8-language local static code analysis**, or **PR diff CI drift checks (`archify-action`)**. Pick **`diagram-design` (`cathrynlavery/diagram-design`, `MIT`)** when you want prompt-driven editorial templates spanning 54 stylized HTML/SVG layouts without a layout compiler or editor UI.

<span id="verdict" class="section-anchor" aria-hidden="true"></span>

## Quick verdict: deterministic compiler vs editorial prompt templates

- **Choose Archify** when diagram accuracy, repeat stability, and post-generation editing matter: typed JSON IR, automated overlap/crossing/clipping validation (with real-browser checks by default for native diagrams), offline `Shift+E` Direct Edit, clickable `file:line` source links, 8 SVG presets (4 engineering + 4 hand-drawn), and 100% local `Apache-2.0` licensing.
- **Choose `diagram-design`** when you want fast, minimal, designer-styled single-file HTML/SVG sketches driven directly by prompt recipes across 54 editorial diagram formats — and you do not mind regenerating through the LLM whenever layout or copy shifts.
- **Both run locally inside coding agents:** Neither forces a hosted SaaS subscription or cloud rendering backend. Choose based on whether you want a **validated compiler + interactive viewer** (Archify) or **pure prompt-driven editorial SVG templates** (`diagram-design`).

<span id="architecture-difference" class="section-anchor" aria-hidden="true"></span>

## Why deterministic JSON IR beats prompt-only HTML/SVG

The biggest architectural split between the two tools is how layout coordinates get produced:

- **`diagram-design` relies directly on the LLM for layout and SVG markup.** Its own README is transparent about this trade-off: *"Output quality depends on the model you run it with, and the same prompt can lay out differently..."* When a diagram grows dense or you switch models, spacing, label clearance, and connector crossings can drift between runs.
- **Archify compiles typed JSON through deterministic native renderers.** Your agent writes semantic structure (nodes, edges, stages, lanes, lifelines, entities), and Archify's deterministic engine calculates routes, wraps CJK/Latin labels, validates geometry, and runs real-browser checks before delivery. Re-running the same JSON always produces the same layout.

<span id="editability-and-exports" class="section-anchor" aria-hidden="true"></span>

## Direct Edit, exports, and multi-language delivery

Every native Archify HTML file includes **opt-in offline editing and rich handoff options** that prompt-only templates omit:

- **Offline `Shift+E` Direct Edit:** Drag nodes with magnetic alignment guides, marquee multi-select, inline label/style editing, undo/redo/reset, and per-edit `localStorage` drafts when browser storage is writable across **7 `movable` families** (`architecture`, `workflow`, `dataflow`, `lifecycle`, `erd`, `class`, `tree`). `sequence`, `timeline`, and `waterfall` stay in `labels` mode so proportional axes and sequence columns remain locked. Press **Save** (`Ctrl`/`⌘` + `S`) before **Done** to persist the edited standalone HTML directly (distinct from CLI `archify build --patch`, which writes `candidate.json` into a new build directory).
- **Bi-directional whiteboard & slide formats:** Export native **`.excalidraw`** offline from both the Viewer and `archify export-excalidraw`. Export editable **PowerPoint (`.pptx`)** Story decks via the CLI (**`archify story pptx`** — CLI-only, not inside the Viewer menu), plus 1080p 60 fps WebM/MP4 Story video. By contrast, `diagram-design` supports Excalidraw import-only redrawing (no `.excalidraw` or `.pptx` export) and requires local Python + Playwright for PNG/PDF rasterization.
- **10 bundled Viewer locales:** Built-in UI localization (`en`, `zh-CN`, `zh-TW`, `es`, `ko`, `ar`, `ru`, `th`, `ja`, `pt-BR`) and CJK-aware wrapping, compared with `diagram-design`'s English-only README.

<span id="comparison" class="section-anchor" aria-hidden="true"></span>

## Side-by-side comparison: Archify vs `diagram-design`

| Dimension | Archify (`tt-a1i/archify`) | `diagram-design` (`cathrynlavery/diagram-design`) |
| --- | --- | --- |
| **License** | Strictly **`Apache-2.0`** | `MIT` |
| **Layout engine** | Deterministic typed JSON IR + automated geometry & real-browser checks | LLM prompt templates emitting HTML/SVG directly (model-dependent layout) |
| **Diagram types** | 10 native interactive types + 4-style one-page explainers + 8 SVG presets | Self-described 54 editorial diagram types (prompt patterns) |
| **Post-generation editing** | Offline **`Shift+E` Direct Edit** (7 `movable`, 3 `labels`) + **Save** (`Ctrl`/`⌘` + `S`) HTML | No built-in direct canvas editor (re-prompt LLM to rewrite HTML/SVG) |
| **Interactive exploration** | Search, Focus, Reach, Route, Legend filters, pan/zoom in single offline HTML | Static self-contained HTML + SVG |
| **Excalidraw & `.pptx` export** | Native **`.excalidraw`** export (Viewer + CLI) + **CLI-only `.pptx`** (`archify story pptx`) | Excalidraw import-only; no `.excalidraw` or `.pptx` export |
| **PNG / Video export** | Browser Viewer exports PNG/JPEG/WebP/SVG + 1080p 60 fps Story video | PNG/PDF require local Python + Playwright; no Story video |
| **Code analysis & CI drift** | 8-language local static analysis (incl. Kotlin) + `file:line` links + `archify-action` (`ts`, `py`, `java`, `kotlin`) | None native |
| **Localization** | 10 bundled Viewer locales + CJK label wrapping | English-only README |
| **Zero-install browser preview** | Client-side [`/mermaid-editor`](mermaid-editor.html) (flowchart, sequenceDiagram, stateDiagram-v2, erDiagram, classDiagram, timeline) | No online Mermaid converter |

*(Privacy note: Archify's local static Code Analysis runs on your machine with zero Archify cloud backend. When you invoke a coding agent such as Claude Code, Codex, or Cursor, prompts and files sent to that agent follow your configured model provider's privacy policy.)*

<span id="when-diagram-design-wins" class="section-anchor" aria-hidden="true"></span>

## Where `diagram-design` genuinely fits well

Stay fair to what `diagram-design` does best:

- **Wide catalog of editorial aesthetic patterns:** If you want a specific stylized axonometric illustration, editorial magazine callout, or one-off visual layout among its 54 prompt patterns — and do not need a strict compiler schema — its templates are concise and expressive.
- **Minimalist zero-UI output:** Pure flat HTML/SVG with no interactive toolbar, search panel, or Viewer chrome when you only want a stripped-down embedded illustration.
- **MIT preference:** If your team specifically prefers `MIT` over `Apache-2.0` (both are permissive commercial-friendly open-source licenses).

<span id="workflow" class="section-anchor" aria-hidden="true"></span>

## Copyable install command & starter prompt

Install official `archify` and companion `archify-pr` (`Apache-2.0`) from `https://archify.si`:

```bash
npx -y skills@latest add https://archify.si --skill archify --skill archify-pr --agent <agent> --global --copy --yes
```

*(Supported `<agent>` IDs: `claude-code`, `codex`, `cursor`, `opencode`, `github-copilot`, `devin`. Omit `--global` for project-only installs.)*

> Map the architecture of [service or repository path] with Archify. Write typed JSON, validate layout with real-browser checks, and deliver one standalone offline HTML file with `Shift+E` Direct Edit enabled. Include clickable source links if inspecting a repo, and remember `.pptx` Story decks are exported via CLI (`archify story pptx`) while `.excalidraw` is available in both the Viewer and CLI.

Explore further: try [Mermaid alternative](mermaid-alternative.html), [draw.io alternative](drawio-alternative.html), [Excalidraw alternative](excalidraw-alternative.html), [D2 alternative](d2-alternative.html), [PlantUML alternative](plantuml-alternative.html), [5-tool Docker benchmark](benchmark.html), or [Claude Code, Codex & Cursor playbooks](claude-code-codex-diagrams.html).
