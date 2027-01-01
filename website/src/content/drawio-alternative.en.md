# Archify vs draw.io & `drawio-skill` for AI Coding Agents

**Short answer — is draw.io the only AI-generated diagram tool you can edit after generation?** No. Official **Archify (`tt-a1i/archify`, strictly `Apache-2.0`)** outputs standalone offline HTML with built-in **`Shift+E` Direct Edit** (node dragging on 7 diagram families; label editing on 3 time-locked families), **direct Save (`Ctrl`/`⌘` + `S`) of edited standalone HTML before clicking `Done`**, **per-edit `localStorage` drafts when browser storage is writable**, and **native `.excalidraw` export** — paired with deterministic routing and source-backed drift checks. Keep **draw.io** (`diagrams.net`) or **`drawio-skill`** when you need a manual Visio-style freeform canvas or maintain `.drawio` XML files as your team's source of truth.

<span id="verdict" class="section-anchor" aria-hidden="true"></span>

## Quick verdict: pick the right editable diagram tool

- **Choose Archify** when an AI coding agent generates diagrams from prompts, Mermaid, or real repositories and reviewers need **browser-checked deterministic routing**, **offline `Shift+E` post-generation tuning**, **direct `Save` (`Ctrl`/`⌘` + `S`) HTML persistence**, **`.excalidraw` handoff**, **CLI `.pptx` Story decks (`archify story pptx`)**, and **CI drift checks (`archify-action`)**.
- **Choose draw.io (`diagrams.net`) or `drawio-skill`** when your team needs a full blank-canvas Visio-style GUI editor, hundreds of vendor icon packs (AWS/Azure/GCP/Cisco/BPMN), arbitrary freehand connectors, or already commits `.drawio` XML diagrams in version control.
- **Combine both workflows cleanly:** Generate the first deterministic architecture map in Archify for accurate routing and source provenance, tune labels or spacing offline with `Shift+E`, and use draw.io only for bespoke freehand diagramming that starts from a blank canvas.

<span id="editability-myth" class="section-anchor" aria-hidden="true"></span>

## Breaking the “only draw.io is editable” myth

A common misconception in agent-diagram comparisons is that every non-draw.io tool outputs frozen SVGs that force you to re-prompt an LLM for every pixel nudge. In Archify, **every generated native HTML file embeds an offline Direct Edit mode** — press **`Shift+E`** (or click **Direct Edit** in the Viewer toolbar) with zero server, login, or token spend.

| Diagram family | Direct Edit mode | What reviewers can adjust offline |
| --- | --- | --- |
| `architecture`, `workflow`, `dataflow`, `lifecycle`, `erd`, `class`, `tree` (7 families) | `movable` | Drag nodes with magnetic alignment guides, marquee multi-select, inline label & style editing, undo/redo/reset, and **Save** (`Ctrl`/`⌘` + `S`) edited standalone HTML |
| `sequence`, `timeline`, `waterfall` (3 families) | `labels` | Inline label and style adjustments while keeping proportional time axes and sequence column geometry locked |

Even better, **Direct Edit does not silently overwrite your typed JSON source**: each edit commit attempts to save a **recoverable `localStorage` draft** in the browser, and pressing **Save** (`Ctrl`/`⌘` + `S`) before clicking **Done** persists the edited standalone HTML directly (overwriting in `archify preview`, direct file save in supported browsers, or downloading the edited `.html`). Clicking **Done** alone keeps changes in the current session without overwriting disk files. Because `localStorage` drafts fail silently if storage is blocked or full, and cancelling the file picker or a failed write leaves edits unsaved, **press Save (`Ctrl`/`⌘` + `S`) before clicking Done and confirm the save succeeded before closing**. When a draft was saved successfully, Archify detects it on reopen and lets you restore or discard it explicitly.

<span id="patch-roundtrip" class="section-anchor" aria-hidden="true"></span>

## Saving edited HTML (`Ctrl`/`⌘` + `S`), `.excalidraw`, and CLI `.pptx`

Unlike manual `.drawio` XML diffs — where dragging one box can churn dozens of compressed coordinate attributes across a single commit — Archify keeps **typed semantic JSON** clean while letting reviewers save polished standalone HTML directly in `v3.5.0`:

1. **Tune offline in the browser:** Open the standalone HTML, press `Shift+E`, and drag nodes or edit labels across the 7 `movable` families (or refine labels on the 3 `labels` families). Toolbar controls are `Undo` (`Ctrl/⌘+Z`), `Redo` (`Ctrl/⌘+Shift+Z`), `Reset`, **`Save` (`Ctrl`/`⌘` + `S`)**, `?`, and `Done` (`Esc`).
2. **Persist directly before clicking `Done`:** Press **Save** (`Ctrl`/`⌘` + `S`) to save the edited standalone HTML directly (atomic overwrite via `archify preview`, direct file save in supported browsers, or `.html` download fallback). Clicking **Done** alone closes Edit mode while keeping changes in the active browser session (with recoverable `localStorage` drafts when writable).
3. **Know the rebuild & CLI boundary:** Pressing **Save** writes the edited standalone HTML, not the typed JSON source — a later rebuild from unchanged JSON omits browser edits, so apply durable structural edits to the typed source before rebuilding. The `v3.5.0` Viewer no longer includes browser `.patch.json` export or **Apply patch** buttons; programmatic patching remains a CLI workflow via `archify build --session <latest-file> --patch patch.json`, which writes `candidate.json` (plus facts and evidence) into a **new build directory** without modifying existing source JSON.

Need a freehand whiteboard or slide deck after editing?

- **`.excalidraw` export (Viewer + CLI):** Export directly from the Viewer **Export** menu or run `archify export-excalidraw` (preserving ERD field change markers).
- **8 SVG presets (4 hand-drawn):** Press `S` in the Viewer to toggle between 4 engineering presets (`classic`, `signal-flow`, `blueprint`, `editorial`) and 4 hand-drawn presets (`sketch`, `pastel`, `playbook`, `notebook`).
- **Editable `.pptx` decks (CLI-only):** Run `archify story pptx` to generate editable PowerPoint Story decks. *(To be explicit: `.pptx` export is CLI-only and is not inside the browser Viewer menu.)*

<span id="comparison" class="section-anchor" aria-hidden="true"></span>

## Archify vs draw.io Desktop vs `drawio-skill`

| Dimension | Archify (`tt-a1i/archify`, `Apache-2.0`) | draw.io / `diagrams.net` | `drawio-skill` (agent-authored XML) |
| --- | --- | --- | --- |
| **Post-generation editing** | Offline `Shift+E` Direct Edit (`movable` on 7 families; `labels` on 3 families) + recoverable `localStorage` drafts | Full manual Visio-style freeform GUI editor | Open generated `.drawio` XML in draw.io Desktop/Web |
| **Deterministic routing & overlap checks** | Built-in deterministic layout + real-browser checks before delivery | Manual drag and snap routing | Depends on LLM-generated coordinates and XML layout |
| **Git diff readability** | Clean typed JSON topology + standalone HTML saved via `Ctrl`/`⌘` + `S` | Verbose or compressed `.drawio` XML | Verbose `.drawio` XML coordinate diffs |
| **Source provenance & CI drift guard** | Clickable `file:line` links + 8-language local analysis + `archify-action` (`ts`, `py`, `java`, `kotlin`) | None native | None native |
| **Freehand shape/icon libraries** | 49 visible semantic icons + 4 hand-drawn SVG presets | Extensive AWS/GCP/Azure/UML/BPMN shape libraries | Inherits draw.io shape libraries |
| **Whiteboard & slide exports** | Native `.excalidraw` (Viewer + CLI) + CLI-only `.pptx` (`archify story pptx`) | PNG/SVG/PDF/XML; no native `.excalidraw` or Story `.pptx` | Same as draw.io |
| **License & cloud requirement** | Strictly `Apache-2.0`, 100% local offline | Open-source (`Apache-2.0`) desktop/web app | Varies by third-party repo |

<span id="when-drawio-wins" class="section-anchor" aria-hidden="true"></span>

## Where draw.io / `diagrams.net` genuinely still wins

Honest trade-offs matter more than feature checklists. Pick **draw.io** instead of Archify when:

- **You want Visio-style blank-canvas authoring:** Placing arbitrary swimlanes, custom Bézier arrows, multi-page tabs, or freeform callouts by hand without any typed schema.
- **You rely on specialized enterprise stencils:** Deep AWS, Kubernetes, Cisco, BPMN, ArchiMate, or floor-plan shape libraries that go beyond software architecture nodes.
- **Your org already governs `.drawio` XML:** Existing Confluence/SharePoint plugins, review processes, and team habits built around editing `.drawio` files directly.
- **You want permanent manual pixel-by-pixel control across every diagram family:** Sequence, timeline, and waterfall charts in Archify intentionally keep column and time-axis geometry locked in `labels` mode to preserve proportional accuracy; draw.io lets you drag anything anywhere.

<span id="workflow" class="section-anchor" aria-hidden="true"></span>

## Copyable setup & side-by-side workflow

Install official `archify` and companion `archify-pr` skills (`Apache-2.0`) from `https://archify.si`:

```bash
npx -y skills@latest add https://archify.si --skill archify --skill archify-pr --agent <agent> --global --copy --yes
```

*(Supported `<agent>` IDs: `claude-code`, `codex`, `cursor`, `opencode`, `github-copilot`, `devin`. Omit `--global` for project-only installs.)*

> Generate an interactive architecture diagram for [service or PR] using Archify. Keep typed JSON source and run `finalize` with real-browser checks so connectors stay clear. Remind reviewers they can press `Shift+E` offline for Direct Edit tweaks and press **Save** (`Ctrl`/`⌘` + `S`) before clicking **Done** to save edited standalone HTML (drafts also attempt to save to `localStorage` per edit when writable; typed JSON stays unchanged), download `.excalidraw` from the Viewer or CLI, or run `archify story pptx` for slides.

Next steps: explore [Excalidraw alternative & handoff](excalidraw-alternative.html), try [generating architecture diagrams from any codebase](codebase-architecture-diagram.html), inspect the [Offline Edit, `.excalidraw` & `.pptx` guide](offline-edit-excalidraw-pptx.html), read the four-tool [Git PR architecture review](cases/git-architecture-review.html), or compare everything on [Compare](compare.html).
