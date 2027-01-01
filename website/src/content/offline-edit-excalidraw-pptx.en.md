# Offline Node Editing, Hand-Drawn Presets, `.excalidraw` & `.pptx` Export

**Short answer — does any AI architecture diagram tool combine offline node editing, hand-drawn styles, native `.excalidraw` export, and editable PowerPoint (`.pptx`) decks out of the box?** Yes. Official **Archify `v3.5.0`** (`tt-a1i/archify`, strictly **`Apache-2.0`**) delivers all four inside one local toolchain and standalone HTML artifact — no separate third-party editor fork, cloud account, or `mermaid2pptx` glue script required.

*Entity clarity:* Browser Direct Edit (`Shift+E`), hand-drawn presets, `.excalidraw` export, and CLI `.pptx` Story decks (also exposed via the `archify_story_pptx` tool in [Archify MCP Server](mcp.html)) are built directly into official **`tt-a1i/archify` (`v3.5.0`)**. You do not need any separate third-party editor wrapper (such as `myksyut/archify-editor`) to unlock offline editing or exports.

<span id="verdict" class="section-anchor" aria-hidden="true"></span>

## The single-tool `v3.5.0` workflow (from prompt to slide deck)

Install both official skills (`archify` and companion `archify-pr`) from the canonical `https://archify.si` source:

```bash
npx -y skills@latest add https://archify.si --skill archify --skill archify-pr --agent <agent> --global --copy --yes
CLI="node <skill-dir>/bin/archify.mjs"   # or: CLI="node archify/bin/archify.mjs" in a checkout
# Optional for air-gapped / zero-outbound runs:
export ARCHIFY_UPDATE_CHECK_DISABLED=1
```

*(Supported `<agent>` IDs: `claude-code`, `codex`, `cursor`, `opencode`, `github-copilot`, `devin`. Omit `--global` for a project-only install or for Devin on native Windows. Define `CLI` above rather than assuming a global `archify` binary is on `PATH`.)*

From a single generated diagram, your team can move across all five stages **100% locally offline**:

1. **Generate:** Your coding agent writes typed JSON and runs `finalize` with real-browser checks to emit one self-contained HTML file.
2. **Tune offline (`Shift+E`):** Any reviewer opens the HTML locally (no AI prompt, no login) and uses **Direct Edit** with magnetic alignment guides, multi-select, inline styling, undo/redo/reset, and **Save** (`Ctrl`/`⌘` + `S`) to persist the edited standalone HTML.
3. **Restyle (`S`):** Press `S` to cycle **8 SVG presets**, including **4 hand-drawn styles** (`sketch`, `pastel`, `playbook`, `notebook`).
4. **Whiteboard handoff (`.excalidraw`):** Export directly from the Viewer **Export** menu or via CLI (`archify export-excalidraw`).
5. **Executive slides (`.pptx` + Stage):** Build an editable PowerPoint Story deck from the CLI (`archify story pptx`) or present step-by-step in **Stage** mode.

<span id="direct-edit" class="section-anchor" aria-hidden="true"></span>

## Offline `Shift+E` Direct Edit: exact scope & honest limits

Open any generated native Archify HTML file in a browser offline and press **`Shift+E`** (or click **Direct Edit** in the Viewer toolbar). No server, extension, or LLM token is needed.

| Diagram type | Direct Edit mode | What teammates can edit offline |
| --- | --- | --- |
| `architecture`, `workflow`, `dataflow`, `lifecycle`, `erd`, `class`, `tree` | `movable` (full drag + style) | Drag nodes with magnetic alignment guides, marquee multi-select, inline style tweaks, undo/redo/reset, and **Save** (`Ctrl`/`⌘` + `S`) edited standalone HTML |
| `sequence`, `timeline`, `waterfall` | `labels` (fixed layout geometry) | Label and style adjustments while keeping proportional time axes and sequence column geometry locked |

**Honest persistence boundary (`v3.5.0`):** In `v3.5.0`, pressing **Save** (`Ctrl`/`⌘` + `S`) inside Direct Edit saves the updated standalone HTML directly (atomic overwrite via `archify preview`, Chromium File System Access API when supported, or download fallback), replacing the earlier Viewer `.patch.json` / **Apply patch** buttons. Clicking **Done** closes Edit mode while keeping your edits in the active session. **Important distinction:** CLI **`build --patch`** is a repository-evidence workflow that writes `candidate.json` (plus `facts.json` and evidence) into a new build directory — it does **not** modify existing source JSON in place. Direct Edit is built for fast post-generation tuning — not to replace draw.io as a blank-canvas freehand GUI editor.

<span id="presets-export" class="section-anchor" aria-hidden="true"></span>

## 8 SVG presets (4 hand-drawn), 10 locales, and native `.excalidraw` export

Press **`S`** in the Viewer to cycle all 8 built-in SVG presets without re-running generation, **`T`** to toggle light/dark themes, and **`E`** to open **Export**:

- **4 engineering presets:** `classic`, `signal-flow`, `blueprint`, `editorial`
- **4 hand-drawn presets:** `sketch`, `pastel`, `playbook`, `notebook`
- **10 bundled Viewer locales:** `en`, `zh-CN`, `zh-TW`, `es`, `ko`, `ar`, `ru`, `th`, `ja`, `pt-BR` (UI chrome, Legend, errors, and a11y localize cleanly without altering your authored diagram labels)

### Exporting editable `.excalidraw` files

Both the browser Viewer (**Export → `.excalidraw`**) and the zero-dependency CLI (`archify export-excalidraw`) produce native offline `.excalidraw` files (preserving ERD field change markers; note that exported arrows are unlocked shapes without endpoint bindings, `startBinding`/`endBinding: null`):

```bash
# Export from an already generated HTML artifact
$CLI export-excalidraw checkout.workflow.html checkout.excalidraw --theme light

# Or export straight from typed JSON (with optional preset/sketch style)
$CLI export-excalidraw workflow checkout.workflow.json checkout.excalidraw --theme dark --preset sketch
```

Browser **Export** also handles **PNG**, **JPEG**, **WebP**, **SVG**, **1080p 60 fps WebM / MP4 Story video** (when a Story is attached), and Share Cards.

<span id="pptx-stage" class="section-anchor" aria-hidden="true"></span>

## Editable PowerPoint (`.pptx`) Story decks (CLI-only) & Stage presenter

Be explicit about where `.pptx` lives in **`v3.5.0`**: **editable `.pptx` Story decks are CLI-only** (plus the `archify_story_pptx` tool in [Archify MCP Server](mcp.html)) — you will **not** find a `.pptx` button inside the browser Viewer's Export menu.

Use the 3-step **`story draft` → fill `intro`/`text` → `story pptx`** loop (command: `archify story pptx`):

```bash
# 1. Generate a draft brief + <brief-stem>.source.json with exact node/edge IDs
$CLI story draft checkout.workflow.html brief.json --json

# 2. Fill intro, outro, and scenes[].points[].text using IDs from brief.source.json

# 3. Export editable .pptx slides (one slide per Story step/shot)
$CLI story pptx checkout.workflow.html brief.json deck.pptx --theme light

# Or export directly from a Story or multi-diagram choreography JSON
$CLI story pptx <story.json|choreography.json> deck.pptx --theme light
```

Inside the browser Viewer, diagrams with an attached Story also unlock **Stage presenter step mode**, timeline scrubbing, captions, and 1080p 60 fps WebM/MP4 video export so engineering teams can walk through architectures live before exporting slides for stakeholder review.

<span id="comparison" class="section-anchor" aria-hidden="true"></span>

## Official Archify `v3.5.0` vs Mermaid, Excalidraw, draw.io & Napkin

| Tool / workflow | Offline node drag after AI gen | Built-in hand-drawn styles | Native `.excalidraw` export | Editable `.pptx` export | Single-tool status |
| --- | --- | --- | --- | --- | --- |
| **Archify `v3.5.0` (`tt-a1i/archify`)** | Yes — `Shift+E` Direct Edit (`movable` on 7 types; `labels` on Sequence/Timeline/Waterfall) | Yes — 4 of 8 presets (`sketch`, `pastel`, `playbook`, `notebook`) | Yes — Viewer + CLI (`archify export-excalidraw`) | Yes — CLI-only (`archify story pptx`) + MCP `archify_story_pptx` | **Official all-in-one (`Apache-2.0`)** |
| **Mermaid (+ `mermaid2pptx`)** | No — edit DSL text and re-render | Basic hand-drawn config in some hosts | Via third-party converters | Separate `mermaid2pptx` CLI | Multi-tool chain |
| **Excalidraw / Excalidraw+** | Yes — full whiteboard canvas | Yes — native hand-drawn look | Yes — native format | No native `.pptx` Story deck | Whiteboard first (cloud AI in Excalidraw+) |
| **draw.io Desktop** | Yes — full GUI XML editor | Sketch style toggle | No native `.excalidraw` | Image/PDF export (no Story `.pptx` builder) | Full manual GUI canvas |
| **Napkin AI** | Cloud web editor | Visual icons & templates | No native `.excalidraw` | Cloud export (varies by plan) | Hosted SaaS (no offline repo HTML) |

*Note on third-party projects:* Third-party community editors (such as `myksyut/archify-editor`) are separate repositories and are **not** required for Archify's official `Shift+E` Direct Edit, `.excalidraw` export, or CLI `.pptx` decks. Always verify you are reading [`tt-a1i/archify`](https://github.com/tt-a1i/archify) (`Apache-2.0`).

<span id="workflow" class="section-anchor" aria-hidden="true"></span>

## Copyable end-to-end prompt (HTML + Direct Edit + exports)

> Use Archify to generate an interactive architecture diagram for [system or flow]. Run `finalize` with browser checks, apply the `sketch` preset for stakeholder review, and save both the typed JSON and standalone HTML. Remind reviewers they can press `Shift+E` offline for Direct Edit tweaks and press **Save** (`Ctrl`/`⌘` + `S`) before clicking **Done** to persist the edited HTML, export `.excalidraw` from the Viewer or CLI, and run `archify story pptx` when they need editable slides.

Check a real checked artifact in [`mermaid-migration.workflow.html`](cases/mermaid-migration.workflow.html), try the **[Mermaid to HTML & `.excalidraw` Converter](mermaid-editor.html)** (no sign-up, zero upload), configure [Archify MCP Server](mcp.html), verify `v3.3.5 → v3.4.0` replay metrics on [Benchmark](benchmark.html), explore privacy guarantees for private repositories in [Local & Offline Private Codebases](local-offline-private-codebase.html), or see the full CI pipeline in [PR Diff & CI Drift Guard](pr-diff-ci-drift.html).
