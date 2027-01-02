# Interactive Architecture Diagrams in Cursor (AI Agent Skill Guide)

**Short answer — how do you generate editable, source-verified architecture diagrams inside Cursor without hand-writing Mermaid coordinates?** Install the official open-source **Archify** skill pair (`archify` + companion `archify-pr`, strictly **`Apache-2.0`**) with **`--agent cursor`**. Cursor discovers the installed skills via **`.agents/skills`**, calls Archify's deterministic renderer and real-browser checks locally, and outputs standalone offline HTML with **`Shift+E` Direct Edit** (`movable` on 7 families; `labels` on 3 families). For quick zero-install previews in your browser, paste Mermaid directly into [`/mermaid-editor`](mermaid-editor.html).

This guide completes our coding-agent triad alongside [Claude Code, Codex & Cursor playbooks](claude-code-codex-diagrams.html) with Cursor-specific setup, discovery paths, prompts, troubleshooting, and honest MCP comparisons.

<span id="verdict" class="section-anchor" aria-hidden="true"></span>

## Quick verdict: why pair Cursor with Archify

- **Zero DSL wrestling inside Cursor Composer/Agent:** Describe a request path, retry loop, or pull request in plain language; Archify writes typed JSON, checks layout deterministically, and delivers an interactive single-file HTML diagram.
- **Local-first privacy boundary:** Static dependency extraction (`code-analysis prepare`) runs **100% locally with zero cloud upload and zero LLM tokens** across 8 languages (including Kotlin without JDK). *(When you invoke Cursor Agent for semantic authoring or narration, prompts go to the model provider configured in Cursor — configure a local or internal gateway such as Ollama or vLLM if code must stay inside a private network.)*
- **Editable after generation:** Reviewers open the HTML offline and press **`Shift+E`** (or click **Direct Edit**) to nudge boxes on 7 `movable` types or edit labels on 3 `labels` types, export `.excalidraw`, or run CLI-only `archify story pptx` for slides.

<span id="install-setup" class="section-anchor" aria-hidden="true"></span>

## Cursor install & `.agents/skills` discovery

First list the canonical `https://archify.si` source to confirm it exposes **exactly two skills** (`archify` and `archify-pr`), then install for Cursor with `--agent cursor`:

```bash
# 1) Inspect the canonical source (expect exactly: archify, archify-pr)
npx -y skills@latest add https://archify.si --list --full-depth

# 2) Project-local install (recommended per repo — writes to .agents/skills/)
npx -y skills@latest add https://archify.si --skill archify --skill archify-pr --agent cursor --copy --yes

# 3) Or user-wide global install across repositories
npx -y skills@latest add https://archify.si --skill archify --skill archify-pr --agent cursor --global --copy --yes

# 4) Verify Node.js & package integrity on the reported install path
node <installed-path>/bin/archify.mjs doctor
```

*(If `archify.si` times out, swap in `tt-a1i/archify` in both commands. Always inspect any existing unmanaged `archify` or `archify-pr` directory before confirming replacement.)*

### Verified Cursor path & `.cursor` workspace notes

| Detail | Verified behavior |
| --- | --- |
| **Skill discovery directory** | Project installs land at `.agents/skills/archify` and `.agents/skills/archify-pr`, which Cursor officially scans. **No physical `~/.cursor/skills` path is promised** — rely on the installer-reported `<installed-path>`. |
| **CLI launcher note** | Use `npx -y skills@latest add ... --agent cursor --copy --yes` (note: older `skills@1.5.20` rejects `skills use ... --agent cursor`). |
| **Optional `.cursor` rule tip** | If your team keeps project rules under `.cursor/`, add a short user-authored reminder telling Cursor Agent to call `archify` for multi-hop diagrams or `/archify-pr` for material PR diffs (this file is optional and maintained by your team, not created by the installer). |
| **Skill division of labor** | `archify` owns all 10 native diagram types, 4-style one-page explainers, local `code-analysis`, Direct Edit HTML, and `.excalidraw`/`.pptx` exports. `archify-pr` requires `archify` and adds GitHub PR / GitLab MR change overlays. |

See our dated compatibility verification record in [`docs/cursor-acceptance-2026-07.md`](https://github.com/tt-a1i/archify/blob/8e9e3c91efa0f5a25b418cbb01fdc9b697cb20a4/docs/cursor-acceptance-2026-07.md).

<span id="prompts" class="section-anchor" aria-hidden="true"></span>

## 3 copyable prompts for Cursor Agent

### 1. System or event-processing architecture (no repo required)

> Use Archify to create an interactive architecture diagram for Webhook Client → API Gateway → Event Router → Worker → PostgreSQL, with an explicit failure edge from Worker → Dead Letter Queue labeled `on failure`. Run `finalize` with checks, save both the typed JSON and standalone HTML, and include a brief walkthrough chapter framing the failure path.

### 2. Local codebase map with zero-token static analysis & `file:line` links

First run static analysis locally (zero upload, zero tokens, never executes repository code):

```bash
node <installed-path>/bin/archify.mjs code-analysis prepare . --out ./out/analysis --language ts
```

Then ask Cursor Agent (note: this step sends `./out/analysis` and cited snippets to Cursor's configured model provider — use a local/internal provider like Ollama or vLLM for air-gapped repos):

> Read `./out/analysis` and the cited source lines, then use Archify to map the core request path at the current commit SHA. Bind components and arrows to exact `file:line` paths, flag dependency cycles or boundary violations, and mark unresolved interface dispatch as static unknown instead of guessing.

### 3. Pull request diff walkthrough (`archify-pr`)

> Use `/archify-pr` to explain changes between the merge base and HEAD (`baseSha..headSha`). Mark added, modified, and removed components with one hop of context, run `pr validate`, build the pack (use `--platform gitlab` for GitLab MRs), and show `pr attach --dry-run` before publishing. Do not emit SAFE, LOW RISK, or MERGEABLE verdicts.

For automated GitHub Actions drift checks, use the official **`archify-action`** at `integrations/github-action/action.yml` (there is **no** official `archify-pr-action` repo). See copyable YAML in [PR Diff & CI Drift Guard](pr-diff-ci-drift.html).

<span id="edit-and-bridge" class="section-anchor" aria-hidden="true"></span>

## Offline `Shift+E` Direct Edit & zero-install `/mermaid-editor` bridge

Every native Archify HTML diagram generated in Cursor works completely offline:

- **Direct Edit (`Shift+E`):** **7 diagram families** (`architecture`, `workflow`, `dataflow`, `lifecycle`, `erd`, `class`, `tree`) run in **`movable`** mode (drag with magnetic alignment guides, multi-select, inline label/style edits, undo/reset). **3 diagram families** (`sequence`, `timeline`, `waterfall`) stay in **`labels`** mode so proportional axes and lifeline columns stay aligned.
- **Drafts & `.patch.json` boundary:** Each edit commit attempts to save a browser **`localStorage`** draft when storage is writable (silent no-op if blocked or full), and clicking **Done** closes the editor without overwriting your source JSON or HTML on disk. Download **`.patch.json`** before closing to keep a record — note that Viewer `.patch.json` is **browser-side restore/export only** and is **not** accepted directly by `archify build --patch`.
- **Exports & presets:** Toggle **8 SVG presets** (4 engineering + 4 hand-drawn: `sketch`, `pastel`, `playbook`, `notebook`), export native **`.excalidraw`** from the Viewer or `archify export-excalidraw`, and build editable **`.pptx` Story decks** via **CLI only** (`archify story pptx` — not inside the browser Viewer menu).
- **Zero-install `/mermaid-editor` bridge:** Need to test Archify's deterministic engine before installing the Skill in Cursor? Paste a supported Mermaid `flowchart`/`graph`, `sequenceDiagram` (`>= 2` participants; `Note` omitted with a warning), `stateDiagram-v2`, `erDiagram`, `classDiagram`, or `timeline` subset into [`/mermaid-editor`](mermaid-editor.html#supported-mermaid-syntax-in-the-browser) — 100% client-side, zero upload, with Shift+E editing, editable HTML, SVG and `.excalidraw` export.

<span id="comparison" class="section-anchor" aria-hidden="true"></span>

## Honest comparison: Cursor + Archify vs Mermaid vs Excalidraw MCP

| Workflow in Cursor | Best when you need | Strengths | Honest trade-offs |
| --- | --- | --- | --- |
| **Cursor + Archify (`Apache-2.0`)** | Source-cited architecture maps, dense retry loops, PR diffs & offline HTML reviews | Deterministic routing, 10 native types, 8-language local scan (incl. Kotlin), `Shift+E` Direct Edit, 8 presets (4 hand-drawn), `.excalidraw`, CLI `.pptx`, `archify-action` | Standalone HTML (not inline GitHub Markdown); `.pptx` is CLI-only; not a live multiplayer whiteboard |
| **Cursor + plain Mermaid** | Quick 5–8 node inline diagrams inside `README.md` or PR descriptions | Renders natively on GitHub, GitLab, and Notion with zero build step or Skill install | Overlapping connectors on complex retry loops; static output; host-dependent Dagre/ELK |
| **Cursor + Excalidraw MCP** | Collaborative freehand brainstorming on a shared live whiteboard | Fast human + agent co-editing on one shared canvas, approachable sketch style | Raw LLM `x,y` JSON drifts/overlaps on complex graphs; no built-in static code analysis or CI drift gate |
| **Cursor + draw.io MCP** | Manual Visio-style freeform editing & `.drawio` XML maintenance | Rich enterprise stencil packs (AWS/GCP/BPMN) and full blank-canvas control | Verbose XML diffs; no native 8-language static scan or `archify-action` drift CI |

*Tip:* Keep plain **Mermaid** for small inline Markdown blocks, use **Excalidraw** when humans co-edit a live whiteboard, and use **Archify** when Cursor turns complex code or specs into browser-checked, source-verified diagrams.

<span id="troubleshooting" class="section-anchor" aria-hidden="true"></span>

## Cursor troubleshooting checklist

| Symptom | Verified cause & fix |
| --- | --- |
| Cursor does not discover Archify in a repo | Verify project install wrote `.agents/skills/archify/SKILL.md` (do not look for `~/.cursor/skills`). Start a new Cursor Agent session and run `node <installed-path>/bin/archify.mjs doctor`. |
| `archify-pr` is missing | Re-run with both flags: `--skill archify --skill archify-pr --agent cursor --copy --yes` from `https://archify.si`. |
| Receipt reports `visual_review: skipped` | Happens in Cursor Agent CLI sessions without an image reader. Automated geometry checks still ran — open the generated HTML in a desktop browser to visually verify spacing and chapters. |
| Cannot find `.pptx` in the Viewer Export menu | Expected behavior: `.pptx` Story decks are **CLI-only** (`archify story pptx <story.json> deck.pptx`). Browser Export covers PNG, JPEG, WebP, SVG, WebM/MP4 Story video, and `.excalidraw`. |
| CI fails looking for `archify-pr-action` | There is no official `archify-pr-action`. Use `tt-a1i/archify/integrations/github-action@main` (`archify-action`) with `analysis-path: .`. |
| `archify-action` rejects Go / Rust / C++ | `archify-action` currently bundles `ts`, `py`, `java`, and `kotlin`. Run local `code-analysis prepare` with each language's toolchain instead. |

Next steps: explore [21+ real architecture diagram examples](architecture-diagram-examples.html), check the [AI sequence diagram generator benchmark](ai-sequence-diagram.html), try [zero-install `/mermaid-editor`](mermaid-editor.html), review [Claude Code, Codex & Cursor playbooks](claude-code-codex-diagrams.html), or verify privacy rules on [Local & Offline Private Codebases](local-offline-private-codebase.html).
