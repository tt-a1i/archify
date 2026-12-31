# Archify MCP Server: Local Stdio Diagram Tools for Claude Code, Codex & Cursor

**Short answer — does Archify ship an MCP server?** Yes. Official **Archify (`tt-a1i/archify`, `Apache-2.0`)** ships a **zero-runtime-dependency pure-Node (`>=18`) stdio JSON-RPC 2.0 MCP server** (`archify/mcp/server.mjs`) exposing **8 deterministic tools** over the Model Context Protocol (`2025-03-26` and `2024-11-05`). Run it locally today via `node <skill-dir>/bin/archify.mjs mcp` (or `node archify/mcp/server.mjs` in a repository checkout) with **no cloud backend, API key, or database**.

> **Package availability (honest status):** Local stdio execution works today in `v3.5.0`. The registry manifest `server.json` (`io.github.tt-a1i/archify-mcp`) prepares the planned npm package **`@tt-a1i/archify-mcp`**, which is **not yet published on npm**. Likewise, `@tt-a1i/archify` and a Homebrew formula are not yet published. The unrelated npm package **`archify@0.0.4`** is **not** this project.

<span id="overview" class="section-anchor" aria-hidden="true"></span>

## MCP server vs Agent Skill (use both together)

The MCP server **does not replace** the Archify Agent Skill — they share the same local installation and run completely offline:

- **Agent Skill (`archify` + `archify-pr`):** Semantic diagram planning, authoring rules, type selection, and multi-step repository investigation.
- **MCP Server (`archify-mcp`):** Structured protocol interoperability for MCP clients calling deterministic `get_template`, `validate`, `render`, `finalize`, `export-excalidraw`, `code-analysis`, `story pptx`, and `compare` tools with strict input validation and zero shell execution.

| Property | Value (from `docs/mcp.md`) |
| --- | --- |
| Server name | `archify-mcp` |
| Transport | `stdio` (newline-delimited JSON-RPC 2.0; protocol messages on `stdout`, diagnostics on `stderr`) |
| Protocol versions | `2025-03-26` and `2024-11-05` |
| Runtime | Node.js `>=18`, zero extra npm runtime dependencies |
| License | `Apache-2.0` (bundled MIT components listed in `THIRD_PARTY_NOTICES.md`) |
| Registry namespace (`server.json`) | `io.github.tt-a1i/archify-mcp` (planned npm package `@tt-a1i/archify-mcp`, not yet published) |

<span id="setup" class="section-anchor" aria-hidden="true"></span>

## Copy-ready local stdio configs (Claude Code, Codex CLI, Cursor)

In a repository checkout, run `node archify/bin/archify.mjs mcp` (or `node archify/mcp/server.mjs`). From an installed Skill directory, point to `<skill-dir>/bin/archify.mjs`. Replace `/path/to/archify` below with your actual local path.

### Claude Code

One-line registration via CLI:

```bash
claude mcp add archify -- node /path/to/archify/archify/bin/archify.mjs mcp
```

Or add to your project `.mcp.json`:

```json
{
  "mcpServers": {
    "archify": {
      "command": "node",
      "args": ["/path/to/archify/archify/bin/archify.mjs", "mcp"]
    }
  }
}
```

### Codex CLI

Add to `~/.codex/config.toml`:

```toml
[mcp_servers.archify]
command = "node"
args = ["/path/to/archify/archify/bin/archify.mjs", "mcp"]
```

Or use the JSON-compatible form if your host imports MCP JSON:

```json
{
  "mcpServers": {
    "archify": {
      "command": "node",
      "args": ["/path/to/archify/archify/bin/archify.mjs", "mcp"]
    }
  }
}
```

### Cursor

Add to `.cursor/mcp.json` (project) or `~/.cursor/mcp.json` (global):

```json
{
  "mcpServers": {
    "archify": {
      "command": "node",
      "args": ["/path/to/archify/archify/bin/archify.mjs", "mcp"]
    }
  }
}
```

For air-gapped or zero-outbound environments, set `ARCHIFY_UPDATE_CHECK_DISABLED=1` in the client's `env` block to disable optional delivery update checks.

<span id="tools" class="section-anchor" aria-hidden="true"></span>

## All 8 exposed deterministic tools

Every tool validates inputs strictly, **never invokes a shell**, and returns structured JSON text content (`isError: true` on validation or CLI failure).

| Tool | Description | Key Parameters |
| --- | --- | --- |
| `archify_get_template` | Return a valid starting JSON specimen, text budgets, authoring tips, and next-step hints for a native diagram type | `type`, `detail?` (`"minimal"` \| `"full"`) |
| `archify_validate` | Validate diagram JSON against the official schema and layout/render checks | `type`, `inputPath` \| `diagram`, `withLayout?`, `quality?`, `repoRoot?` |
| `archify_render` | Render validated diagram JSON to standalone interactive HTML (and optional SVG for native types) | `type`, `inputPath` \| `diagram`, `outputPath`, `svgOutputPath?`, `theme?`, `preset?`, `animateFlow?`, `quality?`, `repoRoot?` |
| `archify_finalize` | Run the full verified delivery pipeline (validate, deliver, artifact check, and browser check) and return the receipt | `type`, `inputPath` \| `diagram` \| `markdown`, `outputPath`, `quality?`, `repoRoot?`, `outDir?`, `receiptPath?`, `candidateSha256?`, `browserCheck?`, `writing?`, `updateNotice?` |
| `archify_export_excalidraw` | Export diagram JSON or rendered Archify HTML to editable native `.excalidraw` | `type?`, `inputPath` \| `diagram`, `outputPath`, `theme?`, `preset?`, `style?`, `quality?`, `repoRoot?` |
| `archify_code_analysis` | Run deterministic local static Code Analysis (`ts`/`py`/`go`/`java`/`kotlin`/`rust`/`c`/`cpp`; `ts` covers JS) | `repoPath`, `language?`, `irPath?`, `mapPath?`, `configPath?`, `outDir?`, `failOn?` (default `"never"`) |
| `archify_story_pptx` | Export an Archify Story/choreography JSON (or native HTML + brief/plan JSON) to editable `.pptx` | `inputPath` \| `story`, `nativeHtmlPath?`, `outputPath`, `theme?`, `preset?`, `repoRoot?` |
| `archify_compare` | Compare two architecture diagram snapshots (`base` and `head`) and optionally render an interactive diff HTML | `basePath` \| `base`, `headPath` \| `head`, `outputPath?`, `receiptPath?`, `quality?`, `repoRoot?` |

**Supported diagram types:** 10 native types (`architecture`, `workflow`, `sequence`, `dataflow`, `lifecycle`, `erd`, `tree`, `class`, `timeline`, `waterfall`) plus `explainer` (`archify_validate`, `archify_render`, and `archify_finalize` HTML mode).

*Note on `.pptx` and Direct Edit persistence:* Editable `.pptx` decks are available via CLI (`story draft` → fill `intro`/`text` → `story pptx`) and the **`archify_story_pptx`** MCP tool — there is no `.pptx` button in the browser Viewer Export menu. In `v3.5.0`, Viewer Direct Edit (`Shift+E`) saves standalone HTML directly via **Save** (`Ctrl`/`⌘` + `S`, replacing earlier browser `.patch.json` / **Apply patch** controls). CLI `build --patch` writes `candidate.json` (plus facts/evidence) into a new build directory without modifying existing source JSON.

<span id="comparison" class="section-anchor" aria-hidden="true"></span>

## Honest comparison: Archify MCP vs Draw.io, Excalidraw & Diagrams.so MCP

Different MCP servers optimize for different outputs. Use the lightest tool that matches how your team actually edits and reviews diagrams:

| MCP Server | Output artifact | Deterministic layout & validation | Offline `Shift+E` post-gen edit | Editable `.excalidraw` & `.pptx` | Best fit |
| --- | --- | --- | --- | --- | --- |
| **Archify MCP (`archify-mcp`)** | Standalone interactive HTML (+ SVG, JSON IR, `.excalidraw`, `.pptx`, diff HTML) | **Yes** — schema + layout/routing checks (`archify_validate`) | **Yes** — 7 `movable` types; 3 `labels`-only | **Yes** — `archify_export_excalidraw` & `archify_story_pptx` | Code-backed engineering diagrams, Git PR diffs, zero-upload local teams (`Apache-2.0`) |
| **Draw.io MCP** | `.drawio` XML / diagrams.net editor URL | Partial — relies on XML layout or manual arrangement | Full manual GUI editor in draw.io | No native `.excalidraw` or Story `.pptx` builder | Teams maintaining long-lived `.drawio` XML with vendor cloud icon packs |
| **Excalidraw MCP** | Excalidraw canvas JSON / shared whiteboard elements | No native deterministic solver for dense LLM-authored coordinates | Yes — full multiplayer freehand canvas | Native `.excalidraw`; no Story `.pptx` | Real-time multiplayer brainstorming and freehand sketches |
| **Diagrams.so MCP** | Hosted / generated diagram service output | Service-dependent | Web editor / service-dependent | Service-dependent | Teams wanting a hosted service workflow rather than local offline stdio HTML |

**When not to use Archify MCP:** Choose **Excalidraw MCP** for live multiplayer whiteboarding, **Draw.io MCP** for maintaining vendor-stencil `.drawio` files, or plain **Mermaid** for tiny inline Markdown README snippets.

<span id="registry" class="section-anchor" aria-hidden="true"></span>

## MCP Registry manifest (`server.json`) & source docs

The repository root [`server.json`](https://github.com/tt-a1i/archify/blob/main/server.json) conforms to `https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json`:

- **Namespace:** `io.github.tt-a1i/archify-mcp`
- **Planned npm package:** `@tt-a1i/archify-mcp` *(not yet published; run locally via `node <skill-dir>/bin/archify.mjs mcp`)*
- **Source documentation:** [`docs/mcp.md`](https://github.com/tt-a1i/archify/blob/main/docs/mcp.md)
- **Disambiguation:** The npm package `archify@0.0.4` is unrelated to `tt-a1i/archify`. Homebrew is not yet published.

**No-install browser option:** Just want to convert a Mermaid diagram right now? Open the **[Free Online Mermaid to Interactive HTML & Excalidraw Converter](mermaid-editor.html)** — zero sign-up, zero upload, 100% client-side with `Shift+E` Direct Edit.

Next steps: install the companion Skills on [Start](start.html), review [Claude Code, Codex & Cursor playbooks](claude-code-codex-diagrams.html), inspect [Offline Edit, `.excalidraw` & `.pptx` Export](offline-edit-excalidraw-pptx.html), check privacy guarantees on [Local & Offline Private Codebases](local-offline-private-codebase.html), or compare tools on [Compare](compare.html).
