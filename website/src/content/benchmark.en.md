**Short answer — Archify internal replay (`v3.3.5 → v3.4.0`):** Using `scripts/replay-corpus.mjs` between Archify tags `v3.3.5` (`9045d283`) and `v3.4.0` (`50e924bc`), **34 of 41 built-in examples** received updated SVG geometry with **0 errors**, **3 legacy diagnostics were eliminated**, and `minProjectedNodeTextPx` improved on **10 of 11** changed diagrams (total across 40 measured native diagrams: `319.85 → 331.97 px`). In a separate replay of the 12-node retry workflow ([`mermaid-migration.workflow.json`](cases/mermaid-migration.workflow.json)), short endpoint segments fell **`4 → 1` (`-75%`)** and minimum segment length rose **`8 → 12 px` (`+50%`)** with **0 crossings, 0 bends, and stretch `1.0`**. Every geometry figure below is deterministic and reproducible locally; wall-clock timings vary by CPU load and are reported with both a quiet-host baseline and a second loaded-host re-run.

**Evidence boundary:** The sections below separate **measured Archify `v3.3.5 → v3.4.0` deterministic replay metrics** from **documented capability comparisons** against Mermaid, draw.io, Excalidraw, and D2. They are distinct from the 5-tool external SVG benchmark above — we publish no invented scores, synthetic win rates, or aggregate ratings.

<span id="summary" class="section-anchor" aria-hidden="true"></span>

## Headline replay results (`v3.3.5 → v3.4.0`)

All deterministic layout and routing checks run via `render` plus `check-render-output.mjs` inside temporary Git worktrees (no browser required, zero network calls). Both runs below compared the exact same pinned tags:

- **Base ref:** `v3.3.5` (`9045d28304f325409b5170198633bb653fc203b9`)
- **Candidate ref:** `v3.4.0` (`50e924bcff4a9c89feb831b3ba94539e9cd84f72`)

| Metric | Scope | `v3.3.5` | `v3.4.0` | Delta / Status |
| --- | --- | --- | --- | --- |
| Built-in corpus discovered / compared | `examples/` + `archify/examples/` | 48 / 41 | 48 / 41 | 7 non-diagram JSON skipped, 0 errors |
| Diagrams with updated SVG geometry | 41 built-in diagrams | — | 34 / 41 | 7 unchanged SVGs (HTML Viewer runtime updated) |
| Legacy diagnostic codes eliminated | 3 affected files (of 41) | 5 codes | 2 codes | **3 eliminated** (`9 → 6` corpus total, `0` added) |
| `properCrossings` / `arrowheadCollisions` | 41 built-in diagrams | 0 / 0 | 0 / 0 | Unchanged at zero |
| `microSegmentCount` | 41 built-in diagrams | 0 | 0 | Unchanged at zero |
| `minProjectedNodeTextPx` sum (40 native) | 40 measured native diagrams | 319.85 px | 331.97 px | **10 up, 1 down** (`+12.12 px`; 11 changed: `83.60 → 95.73 px`) |
| `shortEndpointSegmentCount` | 41 built-in diagrams | 5 | 6 | `+1` (`agent-tool-call.workflow`: `2 → 3`) |
| `shortEndpointSegmentCount` | `mermaid-migration.workflow` | 4 | 1 | **`-75%`** (separate `--corpus` replay) |
| `minSegmentPx` | `mermaid-migration.workflow` | 8 px | 12 px | **`+50%`** (`0` crossings, `0` bends, stretch `1.0`) |
| Render + validate time (quiet-host ref) | 41 built-in diagrams | 10,431.5 ms | 9,486.9 ms | **`-944.6 ms` (`-9.1%`, 39/41 faster)** |
| Render + validate time (loaded-host re-run) | 41 built-in diagrams | 19,841.7 ms | 19,456.2 ms | `-385.5 ms` (`-1.9%`, 28/41 faster) |
| Render + validate time (quiet-host ref) | `mermaid-migration.workflow` | 405.2 ms | 338.6 ms | **`-66.6 ms` (`-16.4%`)** |
| Render + validate time (loaded-host re-run) | `mermaid-migration.workflow` | 551.3 ms | 510.3 ms | `-41.0 ms` (`-7.4%`) |

> **Why report two timing rows?** Deterministic geometry (SVG hashes, diagnostic codes, segment lengths, crossings, and text projection) reproduced **byte-for-byte identically** across both runs. Wall-clock duration is inherently host-dependent: the reference run (`10,431.5 → 9,486.9 ms`, `-9.1%`) executed on a quiet host; an independent re-run on a busy multi-worktree host measured `19,841.7 → 19,456.2 ms` (`-1.9%`). Treat geometry metrics as exact regression evidence and timing as directional.

<span id="corpus-41" class="section-anchor" aria-hidden="true"></span>

## 41 built-in examples replay (`v3.3.5 → v3.4.0`)

`scripts/replay-corpus.mjs` scans `examples/` and `archify/examples/` by default. Against the pinned `v3.4.0` corpus checkout (or passing `--corpus` pointing at a `v3.4.0` checkout), out of **48** discovered JSON files, **41** are diagram specs and **7** are non-diagram files skipped cleanly (`checkout-ledger.pr-pack.json`, `checkout-platform-delta.receipt.json`, and 5 locale catalogs: `de.json`, `fr.json`, `fr.partial.json`, `it.json`, `pt.json`). Note: after `v3.4.0`, the test-only fixture `fr.partial.json` moved to `test/fixtures/fr.partial.json`, so reproducing the exact historical `48 / 41 / 7` count requires the pinned `v3.4.0` corpus.

### Coverage by diagram type

All 7 unchanged SVG files are `erd` (3), `class` (2), `explainer` (1), and `waterfall` (1) — their HTML changed only due to the `v3.4.0` Viewer runtime update.

| `diagram_type` | Compared | SVG geometry updated | Unchanged SVG |
| --- | --- | --- | --- |
| `architecture` | 16 | 16 | 0 |
| `workflow` | 4 | 4 | 0 |
| `sequence` | 4 | 4 | 0 |
| `dataflow` | 3 | 3 | 0 |
| `erd` | 3 | 0 | 3 |
| `lifecycle` | 2 | 2 | 0 |
| `timeline` | 2 | 2 | 0 |
| `tree` | 2 | 2 | 0 |
| `waterfall` | 2 | 1 | 1 |
| `class` | 2 | 0 | 2 |
| `explainer` | 1 | 0 | 1 |
| **Total** | **41** | **34** | **7** |

### Legacy diagnostics eliminated (3 cleared, 0 introduced)

| File | `v3.3.5` diagnostic codes | `v3.4.0` diagnostic codes | Result |
| --- | --- | --- | --- |
| `archify/examples/checkout-platform.head.architecture.json` | `composition/label-arrowhead-mask` | *(none)* | Cleared |
| `archify/examples/incident-response.workflow.json` | `composition/viewport-height`, `workflow/group-caption-obscured` | `composition/viewport-height` | `group-caption-obscured` cleared |
| `archify/examples/release-delivery.workflow.json` | `composition/viewport-height`, `workflow/group-caption-obscured` | `composition/viewport-height` | `group-caption-obscured` cleared |

### `minProjectedNodeTextPx` changes (10 up, 1 down)

Among all 41 built-in examples, 11 changed minimum projected node text size (`30` unchanged). Ten improved readability and one regressed (`examples/rag-pipeline.architecture.json`):

| File | `v3.3.5` | `v3.4.0` | Delta |
| --- | --- | --- | --- |
| `archify/examples/deployment-release.lifecycle.json` | 6.52 px | 10.00 px | `+3.48 px` |
| `archify/examples/agent-run.lifecycle.json` | 7.27 px | 10.00 px | `+2.73 px` |
| `archify/examples/deployment-auto.architecture.json` | 7.74 px | 9.00 px | `+1.26 px` |
| `archify/examples/drilldown-integrations.architecture.json` | 9.00 px | 10.00 px | `+1.00 px` |
| `archify/examples/drilldown-overview.architecture.json` | 9.00 px | 10.00 px | `+1.00 px` |
| `archify/examples/drilldown-platform.architecture.json` | 9.00 px | 10.00 px | `+1.00 px` |
| `archify/examples/drilldown-api.dataflow.json` | 6.78 px | 7.75 px | `+0.97 px` |
| `archify/examples/event-stream.dataflow.json` | 6.03 px | 6.89 px | `+0.86 px` |
| `archify/examples/product-analytics.dataflow.json` | 6.03 px | 6.89 px | `+0.86 px` |
| `archify/examples/holiday-planning.workflow.json` | 7.70 px | 8.00 px | `+0.30 px` |
| `examples/rag-pipeline.architecture.json` | 8.54 px | 7.20 px | **`-1.34 px` (trade-off)** |

<span id="mermaid-migration" class="section-anchor" aria-hidden="true"></span>

## 12-node retry workflow replay (`mermaid-migration.workflow.json`)

Many public diagram comparisons stop at simple 4–8 node linear flows. Archify publishes a denser checkout retry case replayed separately via `--corpus docs/cases/mermaid-migration.workflow.json`:

- **Topology (verified from JSON):** **12 nodes**, **3 lanes**, **15 directed edges**, and **10 labeled edges** (`Clear`, `Paid`, `Escalate`, `Approve`, `Reject`, `Incomplete`, `Resubmit`, `Retryable`, `Retry`, `Final` — 8 decision branch labels plus `Resubmit` and `Retry`).
- **Artifacts:** [Interactive HTML result](cases/mermaid-migration.workflow.html) · [Source JSON](cases/mermaid-migration.workflow.json) · [Original Mermaid input & review walkthrough](compare.html#workflows).

| Metric | `v3.3.5` | `v3.4.0` | Delta |
| --- | --- | --- | --- |
| `properCrossings` | 0 | 0 | Unchanged |
| `resolvedCrossovers` | 0 | 0 | Unchanged |
| `maxBends` | 0 | 0 | Unchanged |
| `maxStretch` | 1.0 | 1.0 | Unchanged |
| `shortEndpointSegmentCount` | 4 | 1 | **`-75%`** |
| `minSegmentPx` | 8 px | 12 px | **`+50%`** |
| `microSegmentCount` | 0 | 0 | Unchanged |
| `diagnosticCodes` | `[]` | `[]` | Clean (no warnings) |
| `minLabelRouteClearance` | 14.3 px | 11.8 px | `-2.5 px` (no warning) |
| `minProjectedNodeTextPx` | 8.00 px | 7.37 px | `-0.63 px` (no warning) |
| Render + validate time (quiet-host ref) | 405.2 ms | 338.6 ms | `-66.6 ms` (`-16.4%`) |
| Render + validate time (loaded-host re-run) | 551.3 ms | 510.3 ms | `-41.0 ms` (`-7.4%`) |

<span id="tradeoffs" class="section-anchor" aria-hidden="true"></span>

## Honest trade-offs & remaining open issues

Publishing only winning rows hides real routing trade-offs. Every regression and unresolved issue observed in the `v3.4.0` replay is listed here verbatim from `replay-corpus.mjs` output:

### Per-case regressions & mixed deltas

| File | Changed metrics (`v3.3.5 → v3.4.0`) | Interpretation |
| --- | --- | --- |
| `examples/rag-pipeline.architecture.json` | `minProjectedNodeTextPx`: `8.54 → 7.20 px` (`-1.34 px`) | Only diagram in the 41-item corpus with smaller projected node text. |
| `archify/examples/agent-run.lifecycle.json` | `minProjectedNodeTextPx`: `7.27 → 10.00 px`; `minLabelRouteClearance`: `26.4 → 17.9 px`; `minSegmentPx`: `34 → 22 px` | Stronger text readability traded against tighter clearance and shorter segments. |
| `archify/examples/agent-tool-call.workflow.json` | `minSegmentPx`: `8 → 12 px`; `shortEndpointSegmentCount`: `2 → 3` | Minimum segment length improved, but one additional short endpoint segment appeared. |
| `archify/examples/web-app-auto.architecture.json` | `maxBends`: `1 → 2`; `minSegmentPx`: `40 → 20 px`; `minLabelRouteClearance`: `13.1 → 16.5 px` | Extra bend traded for better label clearance; quiet-host ref also measured `+37.2 ms` (loaded-host re-run: `-110.1 ms`). |
| `archify/examples/deployment-release.lifecycle.json` | `minProjectedNodeTextPx`: `6.52 → 10.00 px`; `minSegmentPx`: `30 → 22 px` | Larger text traded against a shorter minimum segment. |
| `docs/cases/mermaid-migration.workflow.json` | `minLabelRouteClearance`: `14.3 → 11.8 px`; `minProjectedNodeTextPx`: `8.00 → 7.37 px` | No warnings triggered; traded slightly tighter label clearance and smaller projected text for `shortEndpointSegmentCount 4 → 1` and `minSegmentPx 8 → 12 px`. |

### Remaining corpus-wide advisory / layout issues (`v3.4.0`)

Across all 41 built-in diagrams, these counts remained identical between `v3.3.5` and `v3.4.0` (0 new issues introduced, 0 regressions in `properCrossings`, `arrowheadCollisions`, `labelRouteClearanceIssues`, `desktopReadabilityIssues`, or `labelCanvasOverflowIssues`):

| Metric | Remaining count | Affected files |
| --- | --- | --- |
| `viewportHeightIssues` | **3** | `archify/examples/async-job-roundtrip.sequence.json` (1), `archify/examples/incident-response.workflow.json` (1), `archify/examples/release-delivery.workflow.json` (1) |
| `routesOverSuggestedBends` | **1** | `archify/examples/incident-response.workflow.json` (1) |
| `routesOverSuggestedStretch` | **4** | `archify/examples/incident-response.workflow.json` (3), `archify/examples/event-stream.dataflow.json` (1) |

<span id="capabilities" class="section-anchor" aria-hidden="true"></span>

## Documented workflow & format capability comparison (`v3.4.0`)

**Not a measured runtime benchmark:** The table below compares **documented workflows, output formats, and integration boundaries** — we did not run Mermaid, draw.io, Excalidraw, or D2 through `replay-corpus.mjs` because those tools have different input formats and host renderers. For the full selection guide, read [Mermaid Alternatives & Tool Comparison](compare.html) and the four-tool [Git architecture review on `tt-a1i/pr-lens-demo#5`](cases/git-architecture-review.html).

| Capability / workflow | Archify `v3.4.0` | Mermaid | draw.io (`diagrams.net`) | Excalidraw | D2 (`v0.9.0+`) |
| --- | --- | --- | --- | --- | --- |
| Primary input | Plain language, Mermaid draft, typed JSON, or pinned Git repo | Text DSL in Markdown / `.mmd` | GUI drag-and-drop / `.drawio` XML (or `drawio-skill`) | Interactive whiteboard (+ MCP) | Declarative `.d2` text DSL |
| Native GitHub README embed | Export image + link offline HTML | Native fenced code block | Commit exported SVG/PNG | Export image / link | Run CLI/CI to export SVG/PNG |
| Interactive offline HTML deliverable | Single zero-dep file, path tracing, 10 Viewer locales | Usually static SVG/PNG | Static on export; edit in GUI | Static on export | Static SVG/PNG by default |
| Layout & verification checks | Deterministic routing + default real-browser check (native diagrams) | Host-dependent (Dagre / ELK where enabled) | Manual positioning | Manual / whiteboard | Bundled dagre, ELK, and open-source TALA (MPL-2.0) |
| Post-generation canvas editing | Opt-in offline Direct Edit (guides, multi-select, styling, undo/redo; **Save** `Ctrl`/`⌘` + `S` standalone HTML added in `v3.5.0`) | Edit text and re-render | Full freehand GUI editor | Full multiplayer freehand whiteboard | Edit `.d2` and re-render |
| Visual presets & `.excalidraw` / `.pptx` | 8 SVG presets (4 hand-drawn: `sketch`, `pastel`, `playbook`, `notebook`), `.excalidraw` CLI & Viewer export; `.pptx` Story decks are CLI-only (`archify story pptx`) | Theme config / `beautiful-mermaid` | Shape libraries & XML export | Native `.excalidraw` | Themes & sketch mode |
| Automated PR / MR & CI drift guard | `archify-pr` + shipped `archify-action` (`mode`: `auto`, `compare`, `code-analysis`; `language`: `ts`, `py`, `java`, `kotlin`; `fail-on-drift`; inline PR previews require hosted files + `preview-base-url`). GitLab MR Story SVGs require `pr build --platform gitlab` + `pr attach`. | Manual PR text / external scripts | Manual export commit | External / manual | Render image in CI |
| Static Code Analysis (local) | 8 adapters (`ts`, `py`, `java`, `kotlin`, `go`, `rust`, `c`, `cpp`); `archify-action` bundles `ts`, `py`, `java`, `kotlin` | Not built in | Not built in | Not built in | Not built in |

<span id="reproduce" class="section-anchor" aria-hidden="true"></span>

## Reproduce this benchmark locally

Run both commands from a clean clone of [`tt-a1i/archify`](https://github.com/tt-a1i/archify) (Node.js ≥ 18, no browser needed unless passing `--browser-check`). Git refs execute inside isolated temporary worktrees. Pass both pinned `v3.4.0` example directories via repeated `--corpus` flags (do not pass the whole repo root to a single `--corpus`) to reproduce the exact historical `48 / 41 / 7` count:

```bash
# 1. Replay all 41 built-in examples from the pinned v3.4.0 corpus (48 discovered, 7 non-diagram skipped)
git worktree add --detach /tmp/archify-v3.4.0 v3.4.0
node scripts/replay-corpus.mjs \
  --base v3.3.5 \
  --candidate v3.4.0 \
  --corpus /tmp/archify-v3.4.0/examples \
  --corpus /tmp/archify-v3.4.0/archify/examples \
  --allow-diffs \
  --json replay-41.json \
  --markdown replay-41.md
git worktree remove /tmp/archify-v3.4.0

# 2. Replay the 12-node retry workflow separately
node scripts/replay-corpus.mjs \
  --base v3.3.5 \
  --candidate v3.4.0 \
  --corpus docs/cases/mermaid-migration.workflow.json \
  --allow-diffs \
  --json replay-mermaid-migration.json
```

### What this benchmark does not claim

- It measures **deterministic Archify-to-Archify replay** (`v3.3.5` vs `v3.4.0`), not a head-to-head latency race against Mermaid, draw.io, Excalidraw, or D2.
- Default `replay-corpus.mjs` runs `render` plus `check-render-output.mjs` without launching a browser; pass `--browser-check` to execute the full `finalize` browser validation chain.
- Automated layout and routing checks verify structural geometry and readability rules — not whether business logic or architecture claims in a diagram match production runtime behavior.
- Wall-clock `durationMs` depends on hardware, Node.js version, and concurrent CPU load; reproduce timing ratios on an idle host with multiple trials.

Next steps: read the focused [Mermaid alternative guide](mermaid-alternative.html), follow the [Claude Code, Codex & Cursor playbooks](claude-code-codex-diagrams.html), inspect [Offline Edit, `.excalidraw` & `.pptx` Export](offline-edit-excalidraw-pptx.html), configure [PR Diff & CI Drift Guard](pr-diff-ci-drift.html), review [Local & Offline Private Codebases](local-offline-private-codebase.html), read the full [Mermaid Alternatives & Tool Comparison](compare.html), inspect the four-tool [Git architecture review on `pr-lens-demo#5`](cases/git-architecture-review.html), browse validated examples in the [Proof Lab](gallery.html), or install Archify from [Start](start.html).
