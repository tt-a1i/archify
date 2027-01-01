# Mermaid Alternative for AI Coding Agents: Editable & Interactive Diagrams

**Short answer — when should AI coding agents switch from Mermaid to Archify?** Keep **Mermaid** when you need a compact ~5-node diagram embedded directly inside a GitHub README or Markdown fence where native inline rendering beats interactivity. Switch to **Archify** (`v3.5.0`, Apache-2.0) when workflows grow past **12+ nodes with retry loops**, when reviewers need **click-to-trace upstream/downstream paths and source file/line provenance**, or when teammates need **editable AI architecture diagrams** with **offline `Shift+E` Direct Edit** — no more re-prompting 5 times just to move one box — plus hand-drawn SVG presets, `.excalidraw` whiteboards, or CLI-only `.pptx` Story decks. Need an instant zero-install conversion? Try the **[Mermaid to HTML & `.excalidraw` Converter](mermaid-editor.html)** (no sign-up, zero upload).

In our worked checkout retry case ([`mermaid-migration.workflow.json`](cases/mermaid-migration.workflow.json), **12 nodes, 3 lanes, 15 directed edges, 10 labeled edges**), Archify's `v3.3.5 → v3.4.0` deterministic replay cut `shortEndpointSegmentCount` from **`4 → 1` (`-75%`)** and raised `minSegmentPx` from **`8 → 12 px` (`+50%`)** with **0 crossings, 0 bends, and stretch `1.0`** — while honestly trading slightly smaller projected node text (`8.00 → 7.37 px`, no warning).

<span id="verdict" class="section-anchor" aria-hidden="true"></span>

## Honest rubric: when to keep Mermaid vs when to switch to Archify

Not every diagram needs an interactive HTML artifact. Over-engineering a four-box README sketch adds an extra build step with zero reader benefit. Use the table below to pick the lightest tool that keeps failure and return paths readable.

| Scenario | Recommended tool | Why |
| --- | --- | --- |
| Small ~5-node linear flow inside a README or PR description | **Keep Mermaid** (or `beautiful-mermaid`) | Renders natively in GitHub/GitLab Markdown fences with zero artifact step and trivial text diffs. |
| Quick 1-on-1 sketch where people drag boxes freely in real time | **Excalidraw** (or Excalidraw via MCP) | Live multiplayer whiteboard; no structured schema required. |
| Long-lived `.drawio` XML edited visually in a full GUI | **draw.io** (or `drawio-skill`) | Full freehand GUI editor that preserves manual coordinates across refreshes. |
| Text-diff DSL models in classic CI pipelines | **PlantUML, D2 (`v0.9.0+`), or LikeC4** | Mature declarative formats; D2 bundles dagre, ELK, and open-source TALA (MPL-2.0). |
| 12+ node workflows with labeled branches & bidirectional retry loops | **Switch to Archify** | Deterministic layered routing + real-browser inspection by default prevents overlapping arrows and clipped labels. |
| Codebase architecture review needing source provenance | **Switch to Archify** | Click any node to highlight upstream/downstream reach, inspect pinned file/line links, and pair with local static Architecture Diagnosis (8 languages). |
| Post-generation tweaks by non-AI teammates | **Switch to Archify** | Opt-in offline `Shift+E` Direct Edit mode (alignment guides, multi-select, inline styling, undo/redo, **Save** `Ctrl`/`⌘` + `S` HTML). |
| Hand-drawn polish or stakeholder presentation handoff | **Switch to Archify** | 4 hand-drawn SVG presets (`sketch`, `pastel`, `playbook`, `notebook`), offline `.excalidraw` export, and CLI `.pptx` Story decks (`archify story pptx`). |

Before abandoning Mermaid on an existing doc, test two low-cost tweaks first: shorten branch labels, compare `flowchart LR` against `flowchart TD`, and enable [Dagre or ELK layouts](https://mermaid.js.org/config/layouts) where your Markdown host supports them. If reviewers can still trace every retry and cancellation branch cleanly inline, keep Mermaid.

<span id="why-overlap" class="section-anchor" aria-hidden="true"></span>

## Why Mermaid flowcharts overlap on complex retry loops

Inline Mermaid diagrams work well on acyclic trees and short happy paths. Overlap and unreadable spaghetti appear once three forces collide in the same diagram:

1. **Cross-lane return edges:** A payment flow that escalates to manual review, loops back for missing proof (`Incomplete → Collect proof → Resubmit`), and retries transient bank errors (`Retryable → Back off → Request payment`) creates competing bidirectional channels across swimlanes.
2. **Dense edge labels:** Putting concise business conditions on 10 out of 15 edges (`Clear`, `Paid`, `Escalate`, `Approve`, `Reject`, `Incomplete`, `Resubmit`, `Retryable`, `Retry`, `Final`) expands label bounding boxes far past what naive midpoint placement expects.
3. **Host-dependent layout engines:** A diagram that looks acceptable in your local VS Code preview can render with clipped labels or awkward crossings inside GitHub's pinned Mermaid version when ELK is disabled or unavailable.

Archify approaches this differently: instead of shipping raw Mermaid text to an unknown viewer, your agent writes **typed JSON IR**, runs deterministic corridor routing (`render` + `check-render-output.mjs`), and performs **real-browser inspection by default** for native diagrams before writing one self-contained HTML file.

<span id="migration-replay" class="section-anchor" aria-hidden="true"></span>

## Worked migration: 12-node checkout retry workflow (`v3.4.0` replay)

Below is the original Mermaid draft representing an order review and payment retry workflow (**12 nodes, 3 lanes, 15 directed edges, 10 labeled edges** — 8 decision branch labels plus `Resubmit` and `Retry`):

```mermaid
flowchart LR
  subgraph Review
    proof[Collect proof]
    review{Manual review}
    deny[Record denial]
    cancel[Cancel order]
  end
  subgraph Checkout
    submit[Submit order]
    risk{Risk screen}
    pay[Request payment]
    ship[Release order]
  end
  subgraph Payments
    wait[Back off]
    result{Bank response}
    fail[Log failure]
    receipt[Issue receipt]
  end
  submit --> risk
  risk -->|Clear| pay
  pay --> result
  result -->|Paid| receipt
  receipt --> ship
  risk -->|Escalate| review
  review -->|Approve| pay
  review -->|Reject| deny
  deny --> cancel
  review -->|Incomplete| proof
  proof -->|Resubmit| review
  result -->|Retryable| wait
  wait -->|Retry| pay
  result -->|Final| fail
  fail --> cancel
```

When passed to an agent running Archify, the agent performs a **semantic redraw** into [`docs/cases/mermaid-migration.workflow.json`](cases/mermaid-migration.workflow.json) and renders the interactive [checked workflow HTML](cases/mermaid-migration.workflow.html). You can click any node to isolate its upstream/downstream path and confirm that `Final` reaches `Cancel order` without looping back into `Request payment`.

### Verified deterministic replay metrics (`v3.3.5 → v3.4.0`)

Reproduced via `node scripts/replay-corpus.mjs --base v3.3.5 --candidate v3.4.0 --corpus docs/cases/mermaid-migration.workflow.json --allow-diffs` (see full 41-diagram corpus report in [Benchmark](benchmark.html)):

| Metric | `v3.3.5` | `v3.4.0` | Delta / Status |
| --- | --- | --- | --- |
| `properCrossings` | 0 | 0 | Unchanged |
| `resolvedCrossovers` | 0 | 0 | Unchanged |
| `maxBends` | 0 | 0 | Unchanged |
| `maxStretch` | 1.0 | 1.0 | Unchanged |
| `shortEndpointSegmentCount` | 4 | 1 | **`-75%`** |
| `minSegmentPx` | 8 px | 12 px | **`+50%`** |
| `microSegmentCount` | 0 | 0 | Unchanged |
| `diagnosticCodes` | `[]` | `[]` | Clean (no warnings) |
| `minLabelRouteClearance` | 14.3 px | 11.8 px | `-2.5 px` (honest trade-off, no warning) |
| `minProjectedNodeTextPx` | 8.00 px | 7.37 px | `-0.63 px` (honest trade-off, no warning) |
| Render + validate time (quiet-host ref) | 405.2 ms | 338.6 ms | `-66.6 ms` (`-16.4%`) |
| Render + validate time (loaded-host re-run) | 551.3 ms | 510.3 ms | `-41.0 ms` (`-7.4%`) |

> **Important limit — semantic redraw, not lossless conversion:** Archify does not run a drop-in Mermaid parser or guarantee lossless round-tripping of arbitrary Mermaid syntax. `classDef` styles, `click` callbacks, and host-specific layout directives do not carry over automatically. Always verify that every branch label, decision, and return target matches the original draft (and the actual business policy).

<span id="post-gen-edit" class="section-anchor" aria-hidden="true"></span>

## Offline `Shift+E` Direct Edit, presets, and `.excalidraw` / `.pptx` handoff

One common frustration with generated Mermaid diagrams is that nudging a label or aligning two boxes requires re-prompting an AI agent and hoping the rest of the layout doesn't jump. Archify separates initial generation from final polish:

- **Offline Direct Edit (`Shift+E`):** Every generated standalone HTML Viewer includes an opt-in **Direct Edit** toggle (click `Direct Edit` in the toolbar or press `Shift+E`; disabled inside embedded iframes). It supports magnetic alignment guides, multi-select, inline styling, undo/redo/reset, and **Save** (`Ctrl`/`⌘` + `S`) to persist the edited standalone HTML directly (overwriting in `archify preview`, direct file save in supported browsers, or `.html` download). **Exact scope:** 7 types (`architecture`, `workflow`, `dataflow`, `lifecycle`, `erd`, `class`, `tree`) are `movable`; `sequence`, `timeline`, and `waterfall` stay in `labels` mode to keep time/column geometry locked. Press **Save** before clicking **Done**; clicking **Done** alone keeps changes in the active browser session without overwriting disk files, and browser-local drafts (`localStorage` when writable) can be recovered. It is intentionally scoped to post-generation tuning — not a replacement for draw.io's full freehand GUI canvas.
- **8 SVG visual presets (4 engineering + 4 hand-drawn):** Switch between `classic`, `signal-flow`, `blueprint`, and `editorial`, or hand-drawn `sketch`, `pastel`, `playbook`, and `notebook` without rewriting diagram topology.
- **10 bundled Viewer locales:** Built-in UI localization for `en`, `zh-CN`, `zh-TW`, `es`, `ko`, `ar`, `ru`, `th`, `ja`, and `pt-BR`.
- **Offline `.excalidraw` whiteboard handoff:** Export from the Viewer Export menu or via CLI:

```bash
archify export-excalidraw mermaid-migration.workflow.html mermaid-migration.excalidraw --theme light
```

- **Editable PowerPoint (`.pptx`) Story decks (CLI-only):** Note that `.pptx` export is a CLI workflow rather than a browser Viewer menu item:

```bash
archify story pptx <story.json|choreography.json> deck.pptx --theme light
# Or start directly from a native HTML artifact + brief/plan JSON:
archify story pptx mermaid-migration.workflow.html brief.json deck.pptx --theme light
```

- **1080p 60 fps Story video & Stage mode:** Diagrams with a guided Story support timeline scrubbing, Stage presenter step mode, and browser **Export → Story video** (WebM or MP4).

<span id="try-migration" class="section-anchor" aria-hidden="true"></span>

## Convert an existing Mermaid diagram with Claude Code, Codex, or Cursor

First install both official skills (`archify` and companion `archify-pr`) from `https://archify.si`:

```bash
npx -y skills@latest add https://archify.si --skill archify --skill archify-pr --agent claude-code --global --copy --yes
```

*(Replace `claude-code` with `codex`, `cursor`, `opencode`, `github-copilot`, or `devin`; omit `--global` for a project-only install or for Devin on native Windows.)*

Then paste your Mermaid block with this bounded prompt:

> Use Archify to semantically redraw this Mermaid diagram into an interactive offline workflow HTML file. Keep every node, swimlane, branch label, and return loop verbatim. Do not invent extra steps, owners, or timeouts. Run finalize with browser checks, report any geometry warnings or trade-offs, and keep both the typed JSON source and the original Mermaid beside the HTML for review.

### Verification checklist before replacing Mermaid

1. **Semantic parity:** Confirm every original node, decision label, and return arrow still points to the same target.
2. **Failure-path isolation:** Click the terminal failure node in the HTML Viewer and trace upstream to verify retries cannot silently re-enter after a final decline.
3. **Readability & trade-offs:** Check desktop/mobile zoom and inspect `diagnosticCodes` — automated checks verify geometry, not factual business logic.
4. **Handoff target:** Keep the original Mermaid snippet if GitHub inline README rendering is still mandatory; link the interactive HTML for deep reviews.

For complete setup and codebase/PR workflows across Claude Code, Codex, and Cursor, continue to the [agent diagramming playbooks](claude-code-codex-diagrams.html). For deep dives on single-tool editing and slide exports, see [Offline Edit, `.excalidraw` & `.pptx` Export](offline-edit-excalidraw-pptx.html); for CI drift guards see [PR Diff & CI Drift Guard](pr-diff-ci-drift.html); for private/air-gapped repos see [Local & Offline Private Codebases](local-offline-private-codebase.html). To inspect all 41 built-in replay results and honest regressions, read the [v3.4.0 replay benchmark](benchmark.html).
