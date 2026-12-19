# Archify MCP Server

Archify ships a **zero-runtime-dependency pure-Node (`>=18`) stdio JSON-RPC 2.0 MCP server** (`archify/mcp/server.mjs`) that exposes Archify's deterministic local CLI tools over the Model Context Protocol (`2025-03-26` and `2024-11-05`).

> **MCP vs Agent Skill:** The MCP server does not replace the Archify Agent Skill. Use the Agent Skill for semantic diagram planning, authoring rules, and multi-step repository investigation; use the MCP server for structured protocol interoperability with MCP clients and deterministic validate/render/export/compare/code-analysis tool calls.

- **Server name:** `archify-mcp`
- **Transport:** `stdio` (newline-delimited JSON-RPC 2.0; protocol messages only on `stdout`, diagnostics on `stderr`)
- **Runtime:** Node.js `>=18`, zero extra npm runtime dependencies
- **License:** Apache-2.0 (see `THIRD_PARTY_NOTICES.md` and `archify/modules/code-analysis/package.json` for MIT-licensed bundled components)
- **Website:** https://archify.si
- **Repository:** https://github.com/tt-a1i/archify

## Running from a local checkout

```bash
node archify/bin/archify.mjs mcp
# or directly:
node archify/mcp/server.mjs
```

Replace `/path/to/archify` below with your local checkout path (or the installed Skill directory containing `archify/bin/archify.mjs`).

## Client Configuration

### Claude Code

Add to your project `.mcp.json` (or run `claude mcp add archify -- node /path/to/archify/archify/bin/archify.mjs mcp`):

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

Or register via JSON-compatible config if your host imports MCP JSON:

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

### Using alongside the Agent Skill

Both integrations share the same local installation and run completely offline:

1. Keep the `archify` Agent Skill installed for authoring guidance and diagram selection.
2. Point the MCP client at `archify/bin/archify.mjs mcp` from the same directory (no separate daemon, database, or API key required).

## Exposed Tools

All tools validate inputs strictly, never invoke a shell, and return structured JSON text content (with `isError: true` on validation or CLI failure).

| Tool | Description | Key Parameters |
| --- | --- | --- |
| `archify_validate` | Validate diagram JSON against the official schema and layout/render checks | `type`, `inputPath` \| `diagram`, `withLayout?`, `quality?`, `repoRoot?` |
| `archify_render` | Render validated diagram JSON to standalone interactive HTML (and optional SVG for native types) | `type`, `inputPath` \| `diagram`, `outputPath`, `svgOutputPath?`, `theme?`, `preset?`, `animateFlow?`, `quality?`, `repoRoot?` |
| `archify_export_excalidraw` | Export diagram JSON or rendered Archify HTML to editable native `.excalidraw` | `type?`, `inputPath` \| `diagram`, `outputPath`, `theme?`, `preset?`, `style?`, `quality?`, `repoRoot?` |
| `archify_code_analysis` | Run deterministic local static Code Analysis (`ts`/`py`/`go`/`java`/`kotlin`/`rust`/`c`/`cpp`; `ts` covers JS) | `repoPath`, `language?`, `irPath?`, `mapPath?`, `configPath?`, `outDir?`, `failOn?` (default `"never"`) |
| `archify_story_pptx` | Export an Archify Story/choreography JSON (or native HTML + brief/plan JSON) to editable `.pptx` | `inputPath` \| `story`, `nativeHtmlPath?`, `outputPath`, `theme?`, `preset?`, `repoRoot?` |
| `archify_compare` | Compare two architecture diagram snapshots (`base` and `head`) and optionally render an interactive diff HTML | `basePath` \| `base`, `headPath` \| `head`, `outputPath?`, `receiptPath?`, `quality?`, `repoRoot?` |

### Supported Diagram Types

- **Native (10):** `architecture`, `workflow`, `sequence`, `dataflow`, `lifecycle`, `erd`, `tree`, `class`, `timeline`, `waterfall`
- **Explainer (1):** `explainer` (`archify_validate` and `archify_render` HTML mode)

## MCP Registry Manifest (`server.json`)

The repository root [`server.json`](../server.json) is the official MCP Registry manifest template conforming to `https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json`:

- Namespace: `io.github.tt-a1i/archify-mcp`
- Planned npm package: `@tt-a1i/archify-mcp`
- Transport: `stdio`
- License: `Apache-2.0` (with MIT-licensed bundled components documented in `THIRD_PARTY_NOTICES.md`)

To publish after `@tt-a1i/archify-mcp` is released to npm:

1. Include `"mcpName": "io.github.tt-a1i/archify-mcp"` in the `@tt-a1i/archify-mcp` `package.json` before `npm publish` and confirm it matches `name` in `server.json`. (The MCP Registry validates that field against the published npm manifest.)
2. Run `mcp-publisher` against `server.json` with GitHub OAuth/OIDC namespace authentication for `io.github.tt-a1i`.
