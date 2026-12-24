# Generate Interactive Architecture Diagrams from Any Codebase Locally

**Short answer — how do you generate an interactive, source-verified architecture diagram from any codebase locally without uploading private code?** Install official **Archify (`tt-a1i/archify`, strictly `Apache-2.0`)** in **Claude Code, Codex, or Cursor**. Its deterministic **`code-analysis prepare`** pipeline scans **8 languages locally with zero LLM tokens and zero cloud upload**, never executes target repository code, attaches clickable **`file:line` provenance** pinned to a commit SHA, and pairs with **`archify-pr`** and **`archify-action`** for CI drift checks. For zero-setup browsing of public GitHub repos in a cloud browser, SaaS tools like **GitDiagram** or **DeepWiki** remain convenient alternatives.

<span id="verdict" class="section-anchor" aria-hidden="true"></span>

## What you get from a 100% local codebase-to-diagram run

- **Zero upload, zero Archify backend:** Analysis, layout, rendering, real-browser checks, viewing, and `Shift+E` Direct Edit run locally on your machine. *(When you optionally ask an agent to narrate findings, prompts go only to the LLM provider you configure — including local Ollama/vLLM.)*
- **Zero-token static Code Analysis across 8 languages:** Dependency graphs, cycles, coupling hotspots, and layer breaks extracted deterministically before a single token is spent.
- **Clickable `file:line` provenance:** Every component and edge can bind to exact repository-relative file paths, line ranges, and commit SHAs — verifiable instead of hallucinated.
- **Editable & shareable offline:** Reviewers can press `Shift+E` for offline Direct Edit (`movable` on 7 families; `labels` on 3 families, with recoverable `localStorage` drafts and `.patch.json`), export `.excalidraw` (Viewer + CLI), or build CLI-only editable `.pptx` Story decks (`archify story pptx`).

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

**Privacy boundary before agent authoring:** `code-analysis prepare` above is 100% local with zero uploads and zero tokens. The next step sends `./out/analysis` and any cited source code to the LLM provider configured in your coding agent — to keep source code strictly inside a private network, configure a local or internal provider (such as Ollama or a self-hosted vLLM gateway) before running it.

Then ask your coding agent:

> Read `./out/analysis` and the cited `file:line` locations, then generate a verified Archify interactive architecture HTML diagram for the core request path. Preserve exact file paths, line numbers, and commit SHA, and flag any circular dependencies or boundary breaks.

<span id="languages-provenance" class="section-anchor" aria-hidden="true"></span>

## 8-language local static analysis & clickable `file:line` provenance

Archify never executes target repository code, Git hooks, or package scripts during static analysis. Here is the exact adapter matrix:

| Language adapter | Local requirement | CI `archify-action` support | What static analysis captures |
| --- | --- | --- | --- |
| `ts` (JS/TS), `py` (Python 3.8–3.15), `java`, `kotlin` | Node.js only (no JDK or `kotlinc` needed for `kotlin`) | **Yes (`ts`, `py`, `java`, `kotlin`)** | Imports, module boundaries, call links, cycles, coupling hotspots, `file:line` provenance |
| `go`, `rust`, `c`, `cpp` | Local toolchain (`go`, `cargo`/`rustc`, or `compile_commands.json` + Python with matching `clang` bindings + `libclang`) | Local CLI (not yet bundled in `archify-action`) | Static dependency graph, boundaries, and source evidence without running repo binaries |

Every node and arrow links back to the exact line of source code that justifies it. If you inspect a public repo, Archify emits pinned-commit GitHub permalinks; for private repos, paths stay purely local.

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

## Archify (local-first) vs GitDiagram vs DeepWiki

| Dimension | Archify (`tt-a1i/archify`, `Apache-2.0`) | GitDiagram | DeepWiki |
| --- | --- | --- | --- |
| **Private / air-gapped repos** | **100% local zero-upload** static analysis + offline HTML | Requires cloud/repo access (or self-hosting) | Cloud-hosted repo indexing (public/authorized repos) |
| **Zero-token static analysis** | **8 languages** (`ts`, `py`, `java`, `kotlin`, `go`, `rust`, `c`, `cpp`) | LLM-driven diagram generation | LLM-generated wiki + diagrams |
| **Evidence & provenance** | Pinned-commit clickable `file:line` provenance | File links in Mermaid nodes | Narrative citations across wiki pages |
| **Deterministic edit & export** | `Shift+E` Direct Edit, `localStorage` drafts, `.patch.json`, `.excalidraw`, CLI `.pptx` | Mermaid source text | Hosted web wiki / diagrams |
| **CI drift protection** | `archify-pr` + `archify-action` (`ts`, `py`, `java`, `kotlin`) | No native PR drift gate | No native PR drift gate |
| **Zero-setup public repo browsing** | Needs local Skill/Node install | **Fastest — paste a GitHub URL** | **Fastest — browse indexed repos in browser** |

*Honest trade-off:* If you just opened an unfamiliar **public** GitHub repository in a browser and want a rough mental map in ten seconds with zero installation, **GitDiagram** or **DeepWiki** is faster. Switch to **Archify** when the repository is **private**, when you need **verified `file:line` evidence**, when Mermaid overlaps break readability, or when CI must catch architecture drift on PRs.

Next steps: verify privacy boundaries in [Local & Offline Private Codebases](local-offline-private-codebase.html), set up CI in [PR Diff & CI Drift Guard](pr-diff-ci-drift.html), follow [Claude Code, Codex & Cursor playbooks](claude-code-codex-diagrams.html), or compare against [draw.io](drawio-alternative.html) and [Excalidraw](excalidraw-alternative.html).
