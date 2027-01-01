# Generate Interactive Architecture Diagrams from Any Codebase Locally

Run **Archify** (`Apache-2.0`) on a checkout to trace dependencies with `code-analysis prepare`. This **8-language static analysis** runs locally with zero uploads and no model calls. To turn the evidence into interactive HTML, you can author the diagram yourself or use a coding agent. Check which model will receive the evidence before asking an agent to work on a private repository.

<span id="verdict" class="section-anchor" aria-hidden="true"></span>

## What runs locally?

- **Local processing:** Archify analyzes source, lays out diagrams and renders the HTML on your machine. You can open the file and edit it offline.
- **Zero-token static Code Analysis across 8 languages:** Dependency graphs, cycles, coupling hotspots, and layer breaks extracted deterministically before a single token is spent.
- **Clickable `file:line` provenance:** Every component and edge can bind to exact repository-relative file paths, line ranges, and commit SHAs — verifiable instead of hallucinated.
- **Offline edits and exports:** Press `Shift+E` for Direct Edit. Seven families allow moving nodes and three allow labels only (sequence, timeline, waterfall). The Viewer restores browser drafts from `localStorage` when available, and pressing **Save** (`Ctrl`/`⌘` + `S`) before **Done** persists the edited standalone HTML directly. Export `.excalidraw` in the Viewer or CLI. Editable `.pptx` Story decks require the CLI (`archify story pptx`).

<span id="local-pipeline" class="section-anchor" aria-hidden="true"></span>

## Step-by-step: Claude Code, Codex & Cursor local workflow

Install both official skills (`archify` and companion `archify-pr`) from `https://archify.si`:

```bash
# Replace <agent> with claude-code, codex, cursor, opencode, github-copilot, or devin
npx -y skills@latest add https://archify.si --skill archify --skill archify-pr --agent <agent> --global --copy --yes
node <installed-path>/bin/archify.mjs doctor
```

Run deterministic zero-token analysis against any local repository (no GitHub token required):

```bash
node <installed-path>/bin/archify.mjs code-analysis prepare /path/to/repo \
  --out ./out/analysis \
  --language ts
```

Compare two local commits directly from Git objects:

```bash
node <installed-path>/bin/archify.mjs code-analysis prepare /path/to/repo \
  --base <40-char-base-sha> --head <40-char-head-sha> --language kotlin \
  --out ./out/pr-review
```

**Before agent authoring**, check which files your agent can read. The agent may send `./out/analysis` and source excerpts to its configured LLM. If the code must stay inside your network, use an approved local or internal provider such as Ollama or self-hosted vLLM.

Then ask your coding agent:

> Read `./out/analysis` and the cited `file:line` locations, then generate a verified Archify interactive architecture HTML diagram for the core request path. Preserve exact file paths, line numbers, and commit SHA, and flag any circular dependencies or boundary breaks.

<span id="languages-provenance" class="section-anchor" aria-hidden="true"></span>

## 8-language local static analysis & clickable `file:line` provenance

Archify never executes target repository code, Git hooks, or package scripts during static analysis. Here is the exact adapter matrix:

| Language adapter | Local requirement | CI `archify-action` support | What static analysis captures |
| --- | --- | --- | --- |
| `ts` (JS/TS), `py` (Python 3.8–3.15), `java`, `kotlin` | Node.js only (no JDK or `kotlinc` needed for `kotlin`) | **Yes (`ts`, `py`, `java`, `kotlin`)** | Imports, module boundaries, call links, cycles, coupling hotspots, `file:line` provenance |
| `go`, `rust`, `c`, `cpp` | Local toolchain (`go`, `cargo`/`rustc`, or `compile_commands.json` + Python with matching `clang` bindings + `libclang`) | Local CLI (not yet bundled in `archify-action`) | Static dependency graph, boundaries, and source evidence without running repo binaries |

Check each cited source range before sharing. Use pinned GitHub permalinks for public code and repository-relative paths for private reviews.

<span id="oss-cases" class="section-anchor" aria-hidden="true"></span>

## Real pinned-commit OSS architecture cases

Inspect verified interactive HTML diagrams built with exact commit SHAs and clickable `file:line` evidence across real open-source codebases:

- [Dify plugin sandbox](cases/dify-plugin-sandbox.html) — plugin daemon isolation, RPC boundaries, and execution guards
- [Ollama host proxy, scheduler & runner](cases/ollama-host-proxy-scheduler-runner.html) — request routing, model scheduling, and runner lifecycle
- [Gemini CLI policy, trust & sandbox](cases/gemini-cli-policy-trust-sandbox.html) — workspace trust checks, policy evaluation, and sandboxed tool runs
- [LangGraph Pregel interrupt & checkpoint](cases/langgraph-pregel-interrupt-checkpoint.html) — superstep execution, checkpoint writes, and human-in-the-loop resume
- [MCP TypeScript SDK HTTP auth session](cases/mcp-ts-sdk-http-auth-session.html) — transport initialization, OAuth verification, and session lifecycle
- [Codex approval guardian sandbox](cases/codex-approval-guardian-sandbox.html) — tool approval policy, sandboxing boundaries, and execution flow

Browse the full verified collection on [Cases](cases.html) or inspect the [MCO runtime deep walkthrough](cases/mco-runtime.html).

<span id="ci-drift" class="section-anchor" aria-hidden="true"></span>

## Keep architecture diagrams fresh with `archify-pr` & `archify-action`

Architecture diagrams rot as soon as the next pull request lands. Archify pairs local generation with automated drift checks:

- **`archify-pr` (companion Skill):** Evaluates diff materiality, marks added/modified/removed components, and attaches light/dark SVG previews to GitHub PRs or animated Story SVGs to GitLab MRs (`--platform gitlab`).
- **`archify-action` (official GitHub Action):** Lives at `integrations/github-action/action.yml` inside `tt-a1i/archify` (note: there is no `archify-pr-action`). Supports `analysis-path: .`, `fail-on-drift`, sticky PR comments, and currently bundles **`ts`, `py`, `java`, and `kotlin`**.

See copyable workflow YAML on [PR Diff & CI Drift Guard](pr-diff-ci-drift.html).

<span id="comparison" class="section-anchor" aria-hidden="true"></span>

## Archify, GitDiagram, Repowise, CodeViz or DeepWiki?

| Tool | Start with | Best fit | What to check |
| --- | --- | --- | --- |
| Archify | Local checkout | Verify a call at a pinned `file:line` and send an offline HTML diagram | `code-analysis prepare` uploads nothing. Check model access separately when authoring. |
| [GitDiagram](https://gitdiagram.com/about) | GitHub URL | Get an interactive overview in a browser | Repository permissions for the hosted service |
| [Repowise](https://docs.repowise.dev/intelligence/architecture-diagrams) | Dependency graph | Generate C4 views without a model | Deployment choice and whether you need Structurizr DSL |
| [CodeViz](https://marketplace.visualstudio.com/items?itemName=CodeViz.codeviz) | VS Code workspace | Explore an architecture map down to function calls | Which analysis and AI features are enabled |
| DeepWiki | Indexed repository | Read diagrams alongside wiki explanations | Whether the repository is available in the index |

For a review that must travel with a specific release, open the Archify HTML offline, press **Shift+E** for Direct Edit and export `.excalidraw` for a whiteboard handoff.

Compare [Eraser.io](eraser-alternative.html) and [Lucidchart](lucidchart-alternative.html) for shared workspaces, or [choose a UML view](ai-uml-diagram-generator.html) for an individual service.

Next steps: verify privacy boundaries in [Local & Offline Private Codebases](local-offline-private-codebase.html), set up CI in [PR Diff & CI Drift Guard](pr-diff-ci-drift.html), follow [Claude Code, Codex & Cursor playbooks](claude-code-codex-diagrams.html), or compare against [draw.io](drawio-alternative.html) and [Excalidraw](excalidraw-alternative.html).
