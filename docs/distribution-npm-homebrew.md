# npm, MCP Registry, and Homebrew Tap Distribution

Maintainer guide for publishing Archify's official scoped npm packages, registering the MCP server on the official MCP Registry, updating the Homebrew Tap formula, and submitting to free developer directories.

> **Package names:** Unscoped `archify` and `archify-cli` on npm belong to unrelated third-party packages. Always publish under the official `@tt-a1i` scope:
> - **`@tt-a1i/archify`** — official CLI (`archify`)
> - **`@tt-a1i/archify-mcp`** — official standalone stdio MCP server (`archify-mcp`, Registry ID `io.github.tt-a1i/archify-mcp`)
>
> **License:** `Apache-2.0` (with MIT-licensed bundled `code-analysis` module documented in `THIRD_PARTY_NOTICES.md`).
>
> **Canonical site:** https://archify.si

## 1. Build and Verify npm Packages Locally

Generate both publish-ready package directories into a clean temporary directory outside the repository:

```bash
OUT="$(mktemp -d)"
node scripts/build-npm-packages.mjs --out "$OUT"
```

This creates:

- `$OUT/archify` — `@tt-a1i/archify` (`bin/archify.mjs`)
- `$OUT/archify-mcp` — `@tt-a1i/archify-mcp` (`bin/archify-mcp.mjs`, `"mcpName": "io.github.tt-a1i/archify-mcp"`)

Pack tarballs without publishing and inspect their contents and SHA-256 digests:

```bash
(cd "$OUT/archify" && npm pack)
(cd "$OUT/archify-mcp" && npm pack)
ls -lh "$OUT"/archify/*.tgz "$OUT"/archify-mcp/*.tgz
shasum -a 256 "$OUT"/archify/tt-a1i-archify-*.tgz
```

Run quick smoke checks directly from the staged packages:

```bash
node "$OUT/archify/bin/archify.mjs" --help
node "$OUT/archify/bin/archify.mjs" validate architecture archify/examples/web-app.architecture.json --json
printf '%s\n%s\n' \
  '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"smoke","version":"0.0.0"}}}' \
  '{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}' \
  | node "$OUT/archify-mcp/bin/archify-mcp.mjs"
```

Run the automated bundle contract suite:

```bash
node --test test/npm-homebrew-bundle.test.mjs
```

## 2. Publish to npmjs.com and Verify on the MCP Registry

Ensure you are logged into npm as the maintainer for the `@tt-a1i` scope (`npm whoami`) and publishing from a clean release tag commit where `archify/package.json` and `server.json` carry the same stable SemVer version.

```bash
# Publish CLI package
(cd "$OUT/archify" && npm publish --access public)

# Publish standalone MCP server package
(cd "$OUT/archify-mcp" && npm publish --access public)
```

For prerelease versions (e.g. `3.4.1-dev.1`), pass `--tag next` so `latest` remains on the latest stable release.

### Verify on `registry.modelcontextprotocol.io`

`build-npm-packages.mjs` writes `"mcpName": "io.github.tt-a1i/archify-mcp"` into `@tt-a1i/archify-mcp/package.json` and asserts it matches `server.json` before staging.

After `@tt-a1i/archify-mcp` is live on npm:

```bash
# Verify server.json matches the published version and namespace
node -e 'const s = require("./server.json"); console.log(s.name, s.version, s.packages[0]);'

# Authenticate via GitHub OAuth/OIDC for io.github.tt-a1i and publish
mcp-publisher login github
mcp-publisher publish
```

## 3. Update `tt-a1i/homebrew-tap` (`Formula/archify.rb`)

Download the published `@tt-a1i/archify` npm tarball (or use the exact `.tgz` published above) and compute its SHA-256:

```bash
VERSION="$(node -p 'require("./archify/package.json").version')"
URL="https://registry.npmjs.org/@tt-a1i/archify/-/archify-${VERSION}.tgz"
TARBALL="$(mktemp)"
curl -fsSL "$URL" -o "$TARBALL"
SHA256="$(shasum -a 256 "$TARBALL" | awk '{print $1}')"
rm -f "$TARBALL"

node scripts/build-homebrew-formula.mjs \
  --version "$VERSION" \
  --url "$URL" \
  --sha256 "$SHA256" \
  --out /path/to/homebrew-tap/Formula/archify.rb
```

Validate and push to `tt-a1i/homebrew-tap`:

```bash
ruby -c /path/to/homebrew-tap/Formula/archify.rb
brew audit --strict --formula /path/to/homebrew-tap/Formula/archify.rb
# Then commit and push Formula/archify.rb in tt-a1i/homebrew-tap
```

End-user installation:

```bash
brew tap tt-a1i/tap
brew install archify
archify --help
```

## 4. Free Directory Submission Checklist

After `@tt-a1i/archify`, `@tt-a1i/archify-mcp`, and the MCP Registry entry are live:

- [ ] **Glama** (`https://glama.ai/mcp/servers`) — submit `https://github.com/tt-a1i/archify` (`io.github.tt-a1i/archify-mcp`, `@tt-a1i/archify-mcp`)
- [ ] **PulseMCP** (`https://www.pulsemcp.com/submit`) — submit `io.github.tt-a1i/archify-mcp`
- [ ] **Smithery** (`https://smithery.ai/new`) — connect `tt-a1i/archify` stdio MCP server (`npx -y @tt-a1i/archify-mcp`)
- [ ] **cursor.directory** (`https://cursor.directory`) — submit official Archify MCP & Skill entry pointing to https://archify.si
- [ ] **Claude Directory** (`https://claude.ai/directory/manage`) — submit using `.claude-plugin/marketplace.json` and `.claude-plugin/plugin.json`
