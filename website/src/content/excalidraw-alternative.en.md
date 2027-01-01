# Archify vs Excalidraw & Excalidraw MCP for AI Coding Agents

**Short answer — should AI coding agents generate raw Excalidraw JSON directly?** Usually no for complex software architectures. Raw LLM-authored Excalidraw JSON guesses pixel coordinates, which frequently drifts into overlapping labels, misaligned arrows, and cramped loops. Official **Archify (`tt-a1i/archify`, strictly `Apache-2.0`)** fixes layout first with **deterministic routing and real-browser checks**, adds **4 hand-drawn sketch presets** (`sketch`, `pastel`, `playbook`, `notebook`), and gives you **1-click native `.excalidraw` export** (Viewer + CLI) so Archify and Excalidraw work together cleanly. Keep **Excalidraw** (or **Excalidraw MCP**) when you need a live multiplayer brainstorming whiteboard.

<span id="verdict" class="section-anchor" aria-hidden="true"></span>

## Quick verdict: deterministic generation + whiteboard handoff

- **Use Archify first** when an agent turns specs, Mermaid, or a codebase into a system architecture, retry workflow, sequence, or ERD that must stay legible with zero overlaps — and still look hand-drawn when presenting to stakeholders.
- **Export to Excalidraw when collaboration starts:** Click **Export → `.excalidraw`** in the Archify Viewer (or run `archify export-excalidraw`) to drop a clean, pre-routed diagram directly onto an Excalidraw canvas — ERD change markers included.
- **Use Excalidraw / Excalidraw MCP directly** for live multiplayer design calls, sticky-note ideation, or quick freehand wireframes where people draw together in real time.

<span id="raw-json-drift" class="section-anchor" aria-hidden="true"></span>

## Why raw LLM-generated Excalidraw JSON drifts and overlaps

An `.excalidraw` file stores raw canvas elements with manual `x`, `y`, `width`, `height`, and point arrays. When an LLM generates those coordinates directly via prompt or Excalidraw MCP:

1. **No text-width measurement:** Models estimate label widths by intuition, causing text to spill outside boxes or collide with CJK characters.
2. **Brittle connector routing:** Adding a single node or return loop forces the model to recalculate dozens of absolute endpoint coordinates simultaneously, creating crossed lines and detached arrowheads.
3. **No post-render verification loop:** Without a deterministic layout solver and real-browser geometry check, subtle clipping ships straight into your whiteboard.
4. **Expensive regeneration:** Every tweak asks the LLM to emit a large, fragile JSON coordinate blob instead of updating a compact topology.

Archify flips that workflow: the agent writes **typed semantic JSON** (nodes, groups, typed edges, source `file:line` references), Archify's **deterministic engine** handles placement, label clearance, and connector routing, and **`finalize`** verifies the rendered result in a real browser before delivery.

<span id="sketch-and-export" class="section-anchor" aria-hidden="true"></span>

## 4 hand-drawn sketch presets + 1-click native `.excalidraw` export

Many teams reach for Excalidraw purely for its approachable, hand-drawn aesthetic during design reviews. Inside Archify's standalone offline HTML Viewer, press **`S`** to cycle **8 built-in SVG presets** with zero regeneration:

- **4 hand-drawn presets:** `sketch`, `pastel`, `playbook`, `notebook`
- **4 engineering presets:** `classic`, `signal-flow`, `blueprint`, `editorial`

When you actually want editable whiteboard elements inside Excalidraw, use **native `.excalidraw` export** — available both in the browser Viewer (**Export → `.excalidraw`**) and via the offline CLI (preserving ERD field change markers; note that exported arrows are unlocked shapes without endpoint bindings, `startBinding`/`endBinding: null`):

```bash
# Export from a generated HTML artifact
archify export-excalidraw checkout.workflow.html checkout.excalidraw --theme light

# Export directly from typed JSON with a hand-drawn preset
archify export-excalidraw workflow checkout.workflow.json checkout.excalidraw --theme dark --preset sketch
```

For quick layout nudges *without* leaving HTML, press **`Shift+E`** for offline **Direct Edit**: 7 families (`architecture`, `workflow`, `dataflow`, `lifecycle`, `erd`, `class`, `tree`) support `movable` drag-and-drop with snap guides, while 3 families (`sequence`, `timeline`, `waterfall`) keep column/time axes locked in `labels` mode. Each edit commit tries to save a `localStorage` draft when browser storage is writable (failing silently if blocked); press **Save** (`Ctrl`/`⌘` + `S`) before clicking **Done** to persist the edited standalone HTML directly (clicking **Done** alone keeps changes in the active session without overwriting disk files). Need slides too? Run **`archify story pptx`** *(CLI-only — not inside the browser Viewer menu)*.

<span id="comparison" class="section-anchor" aria-hidden="true"></span>

## Archify vs Excalidraw vs Excalidraw MCP

| Dimension | Archify (`tt-a1i/archify`, `Apache-2.0`) | Excalidraw / Excalidraw+ | Excalidraw MCP (raw JSON tools) |
| --- | --- | --- | --- |
| **Layout accuracy on complex flows** | Deterministic layout + real-browser checks | Manual drag by humans | LLM-guessed `x,y` coordinates (prone to drift/overlaps) |
| **Hand-drawn aesthetic** | 4 built-in presets (`sketch`, `pastel`, `playbook`, `notebook`) | Native hand-drawn canvas | Native hand-drawn canvas |
| **Interoperability** | 1-click native `.excalidraw` export (Viewer + CLI), preserves ERD markers | Native `.excalidraw` format | Native `.excalidraw` format |
| **Offline post-gen edit** | `Shift+E` Direct Edit (`movable` on 7, `labels` on 3) + **Save** (`Ctrl`/`⌘` + `S`) HTML + `localStorage` drafts | Full freehand canvas | Open in Excalidraw canvas |
| **Live multiplayer whiteboard** | No — file/Git-based sharing | **Yes — real-time co-editing** | Depends on host whiteboard room |
| **Codebase analysis & CI drift** | 8-language local analysis + `file:line` links + `archify-action` (`ts`, `py`, `java`, `kotlin`) | None native | None native |
| **Editable `.pptx` Story decks** | Yes — CLI-only (`archify story pptx`) | No native `.pptx` Story deck | No native `.pptx` Story deck |

<span id="when-excalidraw-wins" class="section-anchor" aria-hidden="true"></span>

## Where Excalidraw genuinely still wins

Use **Excalidraw** (or **Excalidraw+**) directly when:

- **Live multiplayer brainstorming is the point:** Three engineers dragging boxes, sticky notes, and rough arrows together during an architecture call or incident retro.
- **Unstructured sketching and wireframes:** Rough UI mockups, mind maps, or informal meeting doodles that have no software topology schema.
- **Embedded note-taking vaults:** Plugins like Obsidian Excalidraw where the whiteboard lives natively inside your personal knowledge graph.

Because Archify exports **native `.excalidraw`**, you never have to choose exclusively: let Archify lay out the complex technical graph deterministically, then open the exported `.excalidraw` file in a live room whenever human brainstorming begins.

<span id="workflow" class="section-anchor" aria-hidden="true"></span>

## Copyable prompt: generate clean, export ready for Excalidraw

Install official `archify` and `archify-pr` (`Apache-2.0`):

```bash
npx -y skills@latest add https://archify.si --skill archify --skill archify-pr --agent <agent> --global --copy --yes
```

> Use Archify to draw [system or workflow] from this repo/spec. Run `finalize` with real-browser checks so zero edges overlap, apply the `sketch` hand-drawn preset, and export both standalone HTML and a native `.excalidraw` file using `archify export-excalidraw` so our team can continue brainstorming on a whiteboard.

Next steps: try the **[Mermaid to HTML & `.excalidraw` Converter](mermaid-editor.html)** (no sign-up, zero upload), compare against [draw.io / `drawio-skill`](drawio-alternative.html), generate diagrams straight from your repo with [Codebase Architecture Diagram](codebase-architecture-diagram.html), review [Offline Edit, `.excalidraw` & `.pptx` Export](offline-edit-excalidraw-pptx.html), or explore [Compare](compare.html).
