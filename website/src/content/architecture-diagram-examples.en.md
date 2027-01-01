# 21+ Interactive Software Architecture Diagram Examples (Real Codebases & 10 Native Types)

**Short answer — where can you inspect real, verifiable software architecture diagram examples instead of toy boxes-and-arrows mockups?** This hub indexes **21 live case articles** on `archify.si` (**16 pinned-commit open-source architecture diagrams**, **2 deep architectural walkthroughs**, and **3 verified task answers**) plus **16 validated Gallery artifacts spanning all 10 native diagram types** — every one shipped as standalone offline HTML with its structured JSON source. Strictly **`Apache-2.0`**, zero login, and directly linked to live [`/mermaid-editor`](mermaid-editor.html).

<span id="verdict" class="section-anchor" aria-hidden="true"></span>

## What makes these architecture diagram examples verifiable

- **Pinned 40-character commits, not generic sketches:** Each of the 16 open-source architecture maps is an independent static source analysis bound to one exact commit SHA with clickable GitHub permalink evidence — explicitly distinguishing direct calls from deployment wiring and static unknowns. *(Independent static analyses, not upstream endorsements or runtime traces.)*
- **Every artifact opens offline & stays editable:** Download or open any HTML diagram with zero cloud backend. Press **`Shift+E`** for offline Direct Edit (**7 `movable` families** with drag & magnetic alignment guides; **3 `labels` families** locking proportional time/column axes), export **`.excalidraw`** (Viewer + CLI), or generate CLI-only editable **`.pptx` Story decks** (`archify story pptx`).
- **Source JSON right next to HTML:** Compare the final interactive layout directly against its typed JSON IR (`cases/*.json`, `gallery/sources/*.json`).

<span id="oss-cases" class="section-anchor" aria-hidden="true"></span>

## 16 pinned-commit open-source software architecture examples

Every case below pairs an evidence-backed article, a standalone interactive HTML diagram, and its typed JSON source:

| Repository & pinned commit | System focus | Live case article & diagram | Source JSON |
| --- | --- | --- | --- |
| `langgenius/dify` @ `8394eb1` | Plugin daemon, `trust_env=False` asymmetry, sandbox & dual Squid SSRF proxies | [Read Dify case](cases/dify-plugin-sandbox.html) · [Interactive diagram](cases/dify-plugin-sandbox.architecture.html) | [JSON](cases/dify-plugin-sandbox.architecture.json) |
| `ollama/ollama` @ `41f5fe1` | Host guard, `:cloud` passthrough proxy, Ed25519 realm check, VRAM scheduler & `llama-server` | [Read Ollama case](cases/ollama-host-proxy-scheduler-runner.html) · [Interactive diagram](cases/ollama-host-proxy-scheduler-runner.architecture.html) | [JSON](cases/ollama-host-proxy-scheduler-runner.architecture.json) |
| `google-gemini/gemini-cli` @ `35ffa2f` | Workspace trust, `.env` proxy/TLS isolation, TOML policy integrity & OS sandbox | [Read Gemini CLI case](cases/gemini-cli-policy-trust-sandbox.html) · [Interactive diagram](cases/gemini-cli-policy-trust-sandbox.architecture.html) | [JSON](cases/gemini-cli-policy-trust-sandbox.architecture.json) |
| `langchain-ai/langgraph` @ `07eb85e` | Pregel durability modes, order-indexed `interrupt()` replay & selective `commit()` | [Read LangGraph case](cases/langgraph-pregel-interrupt-checkpoint.html) · [Interactive diagram](cases/langgraph-pregel-interrupt-checkpoint.architecture.html) | [JSON](cases/langgraph-pregel-interrupt-checkpoint.architecture.json) |
| `anomalyco/opencode` @ `7d1900c` | Optional server auth, opaque shell scanner, `ManagedPolicy` & permission lattice | [Read OpenCode case](cases/opencode-permission-policy-auth.html) · [Interactive diagram](cases/opencode-permission-policy-auth.architecture.html) | [JSON](cases/opencode-permission-policy-auth.architecture.json) |
| `modelcontextprotocol/typescript-sdk` @ `afbf9de` | Streamable HTTP transport, Host guard, OAuth `expiresAt` & `EventStore` replay | [Read MCP TS SDK case](cases/mcp-ts-sdk-http-auth-session.html) · [Interactive diagram](cases/mcp-ts-sdk-http-auth-session.architecture.html) | [JSON](cases/mcp-ts-sdk-http-auth-session.architecture.json) |
| `openai/codex` @ `d482f28` | Approval hooks, human-once locks, Guardian review & OS sandbox backend selection | [Read Codex case](cases/codex-approval-guardian-sandbox.html) · [Interactive diagram](cases/codex-approval-guardian-sandbox.architecture.html) | [JSON](cases/codex-approval-guardian-sandbox.architecture.json) |
| `n8n-io/n8n` @ `b43661d` | Task runner broker grant tokens, WS liveness, drain cap & JS VM `Proxy` membrane | [Read n8n case](cases/n8n-task-runner-broker-sandbox.html) · [Interactive diagram](cases/n8n-task-runner-broker-sandbox.architecture.html) | [JSON](cases/n8n-task-runner-broker-sandbox.architecture.json) |
| `open-webui/open-webui` @ `f8e9e6c` | SHA-256 tool approval hashes, Decisions review, Monty sandbox & SSRF-safe HTTP | [Read Open WebUI case](cases/open-webui-tool-approval-monty-sandbox.html) · [Interactive diagram](cases/open-webui-tool-approval-monty-sandbox.architecture.html) | [JSON](cases/open-webui-tool-approval-monty-sandbox.architecture.json) |
| `cline/cline` @ `fa6a345` | `PluginRegistry` worker transport, `WorkerSandbox` boundary & CLI tool policies | [Read Cline case](cases/cline-plugin-hook-sandbox.html) · [Interactive diagram](cases/cline-plugin-hook-sandbox.architecture.html) | [JSON](cases/cline-plugin-hook-sandbox.architecture.json) |
| `browser-use/browser-use` @ `30dffbb` | Python REPL subprocess group, shared 500-event buffer & CDP domain guard | [Read Browser-Use case](cases/browser-use-repl-guard.html) · [Interactive diagram](cases/browser-use-repl-guard.architecture.html) | [JSON](cases/browser-use-repl-guard.architecture.json) |
| `iflytek/astron-agent` @ `a77c92a` | Console, Agent, Workflow, Knowledge, public nginx bypass & optional Kafka wiring | [Read Astron Agent case](cases/astron-agent-runtime.html) · [Interactive diagram](cases/astron-agent-runtime.architecture.html) | [JSON](cases/astron-agent-runtime.architecture.json) |
| `spf13/cobra` @ `e392f32` | `doc.GenMan` direct callers, `fillHeader` ownership & static-unknown `io.Writer` | [Read Cobra case](cases/cobra-genman.html) · [Interactive diagram](cases/cobra-genman.architecture.html) | [JSON](cases/cobra-genman.architecture.json) |
| `fastapi/fastapi` @ `48f3584` | Dependency injection and cleanup scopes | [Read FastAPI case](cases/fastapi-dependency-injection.html) · [Interactive diagram](cases/fastapi-dependency-injection.architecture.html) | [JSON](cases/fastapi-dependency-injection.architecture.json) |
| `vllm-project/vllm` @ `cde8b75` | Paged attention and scheduling | [Read vLLM case](cases/vllm-paged-attention-scheduler.html) · [Interactive diagram](cases/vllm-paged-attention-scheduler.architecture.html) | [JSON](cases/vllm-paged-attention-scheduler.architecture.json) |
| `infiniflow/ragflow` @ `99b7142` | Document chunking pipeline | [Read RAGFlow case](cases/ragflow-document-chunking-pipeline.html) · [Interactive diagram](cases/ragflow-document-chunking-pipeline.architecture.html) | [JSON](cases/ragflow-document-chunking-pipeline.architecture.json) |

<span id="ten-types" class="section-anchor" aria-hidden="true"></span>

## All 10 native diagram types on `/gallery`

Beyond microservice architecture maps, Archify ships **10 native interactive diagram types** validated with automated geometry receipts on the [Proof Lab (`/gallery`)](gallery.html):

| Native diagram type | Direct Edit mode | Live Gallery example(s) | Typical engineering use |
| --- | --- | --- | --- |
| `architecture` | `movable` | [Production deployment](gallery/artifacts/production-deployment.architecture.html) · [Three-tier web app](gallery/artifacts/web-app.architecture.html) | Services, VPCs, trust zones, ownership & boundary crossings |
| `workflow` | `movable` | [Agent tool call](gallery/artifacts/agent-tool-call.workflow.html) · [Release delivery](gallery/artifacts/release-delivery.workflow.html) · [Incident runbook](gallery/artifacts/incident-response.workflow.html) | Multi-lane approvals, retries, CI/CD gates & rollbacks |
| `sequence` | `labels` | [Cache miss request](gallery/artifacts/cache-miss.sequence.html) · [Async job roundtrip](gallery/artifacts/async-job-roundtrip.sequence.html) | Time-ordered API calls, auth handshakes & webhook retries |
| `dataflow` | `movable` | [Product analytics](gallery/artifacts/product-analytics.dataflow.html) · [Order event stream](gallery/artifacts/event-stream.dataflow.html) | Pipelines, topics, PII isolation, DLQs & governed sinks |
| `lifecycle` | `movable` | [Agent run](gallery/artifacts/agent-run.lifecycle.html) · [Deployment release](gallery/artifacts/deployment-release.lifecycle.html) | State machines, waits, human approvals, retries & terminal states |
| `erd` | `movable` | [Order management schema](gallery/artifacts/orders.erd.html) | Tables, PK/FK/UK keys & crow-foot relationship cardinality |
| `class` | `movable` | [Payment module types](gallery/artifacts/payments.class.html) | Interfaces, contracts, fields, methods & implements edges |
| `tree` | `movable` | [Payment platform hierarchy](gallery/artifacts/payment-platform.tree.html) | Single-parent capability trees, org charts & module taxonomies |
| `timeline` | `labels` | [Payment incident timeline](gallery/artifacts/payment-incident.timeline.html) | Timestamped deploy, alert, rollback & recovery milestones |
| `waterfall` | `labels` | [Checkout request execution](gallery/artifacts/checkout-request.waterfall.html) | Nested parent spans, sequential calls & concurrent fan-out timings |

*(For the 3 `labels`-mode families — `sequence`, `timeline`, and `waterfall` — offline `Shift+E` Direct Edit supports inline label and style edits while keeping proportional axes and column geometry locked.)*

<span id="deep-and-task" class="section-anchor" aria-hidden="true"></span>

## 2 deep architectural reviews & 3 verified task answers

Rounding out all **21 case articles** on [`/cases`](cases.html):

- **4-tool Git PR review (`tt-a1i/pr-lens-demo#5` @ `8bcb443e`):** [Mermaid vs draw.io vs D2 vs Archify for Git Architecture Reviews](cases/git-architecture-review.html) — tests 202 response semantics, idempotency locks, and queue durability side by side.
- **Deep source walkthrough (`MCO` @ `9f1a1cf`):** [MCO Runtime Case](cases/mco-runtime.html) · [Interactive diagram](cases/mco-runtime.architecture.html) — output decoding, streamed writes, and artifact retention cleanup.
- **3 Gallery-bound task answers:** [Cache miss flow](cases/cache-miss-flow.html) (`architecture`), [Event stream delivery](cases/event-stream-delivery.html) (`dataflow`), and [Checkout request waterfall](cases/checkout-request-waterfall.html) (`waterfall`).
- **Plus a 12-node Mermaid migration replay:** [Order review & payment retries (`mermaid-migration.workflow.html`)](cases/mermaid-migration.workflow.html) — also measured in [Mermaid Alternative](mermaid-alternative.html).

<span id="try-live" class="section-anchor" aria-hidden="true"></span>

## Try the engine live or generate a map of your own repo

- **Instant browser sandbox (zero install):** Paste a supported Mermaid `flowchart`/`graph`, `sequenceDiagram` (`>= 2` participants; `Note` omitted with a warning), `stateDiagram-v2`, `erDiagram`, `classDiagram`, or `timeline` subset into [`/mermaid-editor`](mermaid-editor.html#supported-mermaid-syntax-in-the-browser) to test Archify's native deterministic layout engine, 8 presets (4 hand-drawn), Shift+E editing, and editable HTML, SVG and `.excalidraw` export directly in your browser.
- **Local codebase workflow (privacy boundary):** Run `node <installed-path>/bin/archify.mjs code-analysis prepare . --out ./out/analysis --language ts` for **100% zero-upload, zero-token static analysis** across 8 languages (including Kotlin without JDK). Passing `./out/analysis` to your coding agent sends prompts only to the LLM provider you configure (use local Ollama or self-hosted vLLM for private networks).
- **Offline edits & exports:** Inside any standalone HTML diagram, press **`Shift+E`** (drafts attempt to save to browser `localStorage` on each edit commit if writable; press **Save** `Ctrl`/`⌘` + `S` before clicking **Done** to persist the edited standalone HTML directly; `Done` alone closes the editor without overwriting disk files), export `.excalidraw` from Viewer/CLI, or build `.pptx` decks via CLI-only `archify story pptx`.

Next steps: install in [Cursor](cursor-diagrams.html) or [Claude Code & Codex](claude-code-codex-diagrams.html), inspect the [5-tool Docker benchmark](benchmark.html), dive into [AI sequence diagram benchmarks](ai-sequence-diagram.html), browse all 21 articles on [Cases](cases.html), or explore [Proof Lab (`/gallery`)](gallery.html).
