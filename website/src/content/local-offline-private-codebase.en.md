# Local & Offline Architecture Diagrams for Private Codebases (Zero Cloud Upload)

**Short answer — what is the safest offline architecture diagram workflow for private or air-gapped codebases?** Official **Archify (`tt-a1i/archify`, `v3.4.0`, strictly `Apache-2.0`)** has **no Archify cloud backend, no telemetry account, and no upload requirement**. All rendering, validation, browser viewing, **`Shift+E` Direct Edit**, **`.excalidraw` / `.pptx` export**, and **8-language static Code Analysis** (including Kotlin) run **100% locally offline** on your machine. When you optionally ask an AI coding agent to author diagrams, the LLM prompt step uses whichever local (e.g., Ollama / self-hosted endpoint) or enterprise coding-agent provider you configure — never an Archify server.

<span id="verdict" class="section-anchor" aria-hidden="true"></span>

## Why engineering security teams choose local-first artifacts

- **Zero Archify cloud service:** There is no SaaS workspace, login wall, or hosted rendering API behind `archify.si`. Every artifact is written directly to your local disk.
- **Strictly `Apache-2.0` open source:** Audit the entire Skill, CLI, renderers, and Viewer template at [`github.com/tt-a1i/archify`](https://github.com/tt-a1i/archify) under the single `Apache-2.0` license (not MIT or dual-licensed).
- **Zero-token deterministic static analysis:** `archify code-analysis prepare` parses your working tree locally and extracts dependency graphs, cycles, coupling hotspots, and layer-rule breaks without executing repository code, hooks, or package scripts — and without spending a single LLM token.
- **Self-contained offline HTML sharing:** Share one `.html` file inside an air-gapped intranet or ticket system. Readers need only a browser — zero external CDN fonts, zero runtime scripts from the internet, 10 bundled Viewer locales (`en`, `zh-CN`, `zh-TW`, `es`, `ko`, `ar`, `ru`, `th`, `ja`, `pt-BR`), and offline `Shift+E` Direct Edit.

<span id="privacy-boundary" class="section-anchor" aria-hidden="true"></span>

## Transparent privacy boundary (what stays local vs what you configure)

Security reviews fail on vague "100% private" claims. Here is the exact boundary in **`v3.4.0`**:

| Step | Runs locally offline? | Network / data boundary |
| --- | --- | --- |
| **Static Code Analysis (`code-analysis prepare`)** | **Yes — 100% local** | Zero LLM tokens, zero Archify cloud upload; does not execute target repo code, hooks, or package scripts. *(Note: first-time Rust helper build needs cached/network locked crates for `rust.offline`.)* |
| **Diagram rendering & `finalize` browser check** | **Yes — 100% local** | Uses local Node.js + local Chrome/Chromium on your machine; outputs HTML + JSON to your folder. |
| **Optional delivery update check** | **Opt-out for zero outbound** | Delivery may send a GET to the fixed stable manifest for an optional reminder (no version, project data, prompts, or IDs). Set `ARCHIFY_UPDATE_CHECK_DISABLED=1` to disable outbound checks and reminder-state writes. |
| **Viewing, `Shift+E` Direct Edit, browser `.excalidraw` export** | **Yes — 100% local** | Opens from `file://` in any browser with zero external requests or accounts. |
| **CLI `.excalidraw` & `.pptx` export (`archify export-excalidraw`, `archify story pptx`)** | **Yes — 100% local** | Runs offline via local Node.js CLI; `.pptx` Story decks are CLI-only (not inside the browser Viewer). |
| **Optional AI authoring step (natural language → JSON)** | **Depends on your agent** | Uses whichever LLM provider you configure (local Ollama / vLLM / self-hosted endpoint, enterprise VPC, or Claude Code / Codex / Cursor). Archify never proxies or receives prompts. |
| **Optional remote source-link clicks** | **User-initiated only** | If a diagram binds GitHub Permalinks, no request fires until a reader actively clicks that link in a browser with internet access. |
| **Embedded source excerpts in HTML reports** | **Local artifact warning** | Generated Code Analysis HTML embeds captured source excerpts and fix tasks; share the file only with teammates authorized to read that repository. |

<span id="local-analysis" class="section-anchor" aria-hidden="true"></span>

## Zero-token local Code Analysis across 8 languages (incl. Kotlin)

Run Archify's deterministic analyzer completely offline against any local repository — no GitHub connection and no architecture JSON required:

```bash
node <installed-path>/bin/archify.mjs code-analysis prepare /path/to/private-repo \
  --out ./out/private-analysis \
  --language ts
```

Compare two local commits offline without touching GitHub (`--base` and `--head` read local Git objects directly):

```bash
node <installed-path>/bin/archify.mjs code-analysis prepare /path/to/private-repo \
  --base <40-char-base-sha> --head <40-char-head-sha> --language kotlin \
  --out ./out/local-review
```

| Adapter | Local requirement | Network needed? |
| --- | --- | --- |
| `ts` (JS/TS), `py` (Python 3.8–3.15), `java`, `kotlin` | Node.js only (no JDK or `kotlinc` needed for `kotlin`) | **No** |
| `go`, `rust`, `c`, `cpp` | Local language toolchain (`go`, `cargo`/`rustc`, `compile_commands.json` + `libclang`) | **No** once toolchains/caches are provisioned |

<span id="offline-html" class="section-anchor" aria-hidden="true"></span>

## Self-contained HTML sharing with source provenance & Direct Edit

Unlike cloud diagramming tools where losing a workspace link breaks documentation, Archify outputs one portable HTML file that stays readable offline for years:

- **Arrow & node source provenance:** Components and edges record exact repository-relative file paths and line numbers plus the pinned commit SHA.
- **No external runtime dependencies:** Opens offline from disk, email attachments, Confluence/Jira exports, or internal artifact buckets.
- **Interactive without a server:** Search nodes, isolate upstream/downstream reach, cycle **8 SVG presets** (`classic`, `signal-flow`, `blueprint`, `editorial`, plus hand-drawn `sketch`, `pastel`, `playbook`, `notebook`), switch **10 Viewer locales**, toggle **`Shift+E` Direct Edit**, and export `.excalidraw` / PNG / SVG / WebM locally.
- **CLI-only `.pptx` slides:** Run `archify story pptx` locally whenever stakeholders need editable PowerPoint decks without uploading architecture diagrams to a cloud converter.

<span id="comparison" class="section-anchor" aria-hidden="true"></span>

## Archify vs cloud SaaS diagram tools (Eraser.io, Lucidchart, IcePanel)

| Dimension | Archify `v3.4.0` (`Apache-2.0`) | Eraser.io | Lucidchart | IcePanel |
| --- | --- | --- | --- | --- |
| **Cloud backend / account required** | **No** — zero Archify cloud service | Yes — hosted SaaS workspace | Yes — hosted SaaS workspace | Yes — hosted SaaS workspace |
| **Local deterministic code analysis** | **Yes** — 8 languages (incl. Kotlin), zero tokens | Cloud AI / repo integrations | No native 8-lang static analyzer | Manual / modeled C4 workspace |
| **Air-gapped offline HTML viewer** | **Yes** — single file + `Shift+E` Direct Edit | No (hosted document / static export) | No (hosted document / static export) | No (hosted workspace) |
| **Editable `.excalidraw` / `.pptx`** | **Yes** — `.excalidraw` (Viewer+CLI) & `.pptx` (CLI) | Static/cloud exports | Proprietary / cloud exports | Static/cloud exports |
| **Multi-user live editing & RBAC** | No — Git/file-based sharing | Yes | Yes | Yes |
| **License & self-auditability** | **`Apache-2.0`** open source | Proprietary | Proprietary | Proprietary |

*When another offline tool fits better:* Choose **draw.io Desktop** for a blank-canvas manual XML editor, **D2 CLI** or **PlantUML** for text-DSL SVG rendering in Git CI, or **Structurizr Local** if your team already maintains a C4 DSL model. Choose **Eraser.io**, **Lucidchart**, or **IcePanel** when hosted real-time collaboration and enterprise RBAC matter more than zero-upload local files.

<span id="airgapped-setup" class="section-anchor" aria-hidden="true"></span>

## Installing in restricted or air-gapped environments

Standard internet-connected install (canonical source, **`Apache-2.0`**):

```bash
npx -y skills@latest add https://archify.si --skill archify --skill archify-pr --agent <agent> --global --copy --yes
node <installed-path>/bin/archify.mjs doctor
```

For **air-gapped / intranet** machines without npm registry access: download the verified deterministic **`archify.zip`** archive from [`tt-a1i/archify` Releases](https://github.com/tt-a1i/archify/releases) (attached directly to tagged releases), verify it internally, copy it into your agent's skill directory (`~/.claude/skills/` or `~/.agents/skills/`), and run `node <installed-path>/bin/archify.mjs doctor`.

For **strict zero-outbound environments**, disable the optional delivery update check and reminder-state writes (see [`README_EN.md`](https://github.com/tt-a1i/archify/blob/main/README_EN.md) and `archify/bin/finalize.mjs`):

```bash
export ARCHIFY_UPDATE_CHECK_DISABLED=1
# Optional: also suppress offline update notices in delivered HTML
export ARCHIFY_UPDATE_NOTICE_DISABLED=1
```

Pair it with a local model runtime (such as Ollama or an internal vLLM gateway) inside your coding agent to keep prompts, source code, and generated HTML strictly inside your private network.

Next steps: explore [Offline Edit, `.excalidraw` & `.pptx` Export](offline-edit-excalidraw-pptx.html), configure CI checks in [PR Diff & CI Drift Guard](pr-diff-ci-drift.html), or compare tools in [Compare](compare.html).
