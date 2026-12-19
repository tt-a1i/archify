# Cross-Tool Diagram Benchmark Harness

A reproducible, honest comparison harness evaluating **Archify**, **Mermaid**, **D2**, **Graphviz (`dot`)**, and **PlantUML** on **12 equivalent engineering diagram tasks** using the same objective SVG geometry evaluator.

> **No fabricated results:** Only measurements actually executed in the current environment are recorded. External renderers (`mmdc`, `d2`, `dot`, `plantuml`) are detected dynamically and marked `skipped` when absent. Run the pinned Dockerfile below to reproduce the full 5-tool run.

## Quick Start

### 1. Local Archify-only run (zero external binaries)

```sh
node benchmarks/cross-tool/run-benchmark.mjs --tools archify --out benchmarks/cross-tool/results
```

### 2. Full 5-tool reproducible run via Docker

```sh
docker build -f benchmarks/cross-tool/Dockerfile -t archify-cross-tool-bench .
docker run --rm -v "$PWD/benchmarks/cross-tool/results:/out" archify-cross-tool-bench --tools all --out /out
```

The Dockerfile pins:
- Node.js `22.14.0` (`bookworm-slim`)
- `@mermaid-js/mermaid-cli` `11.4.2` (with system Chromium)
- `d2` `0.6.9`
- `graphviz` (Debian Bookworm `dot`)
- `plantuml` `1.2025.0` (with OpenJDK 17 headless)

## Corpus Inventory (12 Equivalent Tasks × 5 Formats)

Every task under `benchmarks/cross-tool/corpus/<task-id>/` ships with a canonical `manifest.json` and 5 structurally equivalent source files (`archify.json`, `mermaid.mmd`, `d2.d2`, `graphviz.dot`, `plantuml.puml`). Equivalence is enforced automatically by `equivalence.mjs`.

| Task ID | Diagram Family | Difficulty | Nodes | Edges | Topology Summary |
| --- | --- | --- | ---: | ---: | --- |
| `checkout-retry-loop` | workflow | hard | 12 | 15 | 3-lane checkout flow with idempotency, fraud review, retry backoff, and DLQ |
| `rag-pipeline` | dataflow | medium | 8 | 8 | Document ingestion, chunking, embedding, vector index, retrieval, and LLM generation |
| `oauth2-pkce-sequence` | sequence | medium | 5 | 10 | OAuth 2.0 Authorization Code + PKCE flow for a public SPA |
| `order-payment-refund` | lifecycle | medium | 8 | 11 | Payment authorization, capture, settlement, decline retry, void, and refund states |
| `kafka-retry-dlq` | dataflow | hard | 8 | 9 | Billing event consumer with 5s/1m retry topics, DLQ, and on-call alert |
| `k8s-ingress-path` | architecture | easy | 7 | 7 | Browser -> Cloud DNS -> LB -> NGINX Ingress -> Service -> Pod -> PostgreSQL |
| `redis-cache-aside` | sequence | easy | 4 | 9 | Cache miss read path with DB fallback and TTL write-through |
| `multi-agent-orchestration` | workflow | hard | 9 | 11 | Planner dispatching research/coding/review agents through policy gate & sandbox |
| `cicd-release-delivery` | workflow | medium | 8 | 9 | PR checks, container build, security scan, staging, canary rollout, and rollback |
| `saas-tenancy-erd` | erd | medium | 6 | 6 | Multi-tenant SaaS schema (`tenant`, `workspace`, `user_account`, `membership`, `subscription`, `audit_event`) |
| `rate-limiter-state` | lifecycle | easy | 6 | 8 | Token-bucket rate limiter transitions across idle, allowing, throttled, limited, cooldown, blocked |
| `microservice-incident-escalation` | architecture | hard | 8 | 10 | API gateway/checkout errors -> Prometheus -> Alertmanager -> PagerDuty -> Runbook -> Slack -> Status Page |

## Metrics Evaluated (`evaluate-svg.mjs`)

- **Valid SVG & viewBox:** Root `<svg>` structure, dimensions, and aspect ratio.
- **Projected font readability:** Raw font sizes (from attributes, inline styles, and `<style>` CSS rules) projected into both `1440×900` (fit box `1280×720`, matching `benchmarks/diagram-quality/browser.mjs`) and `1280×720` (fit box `1152×592`).
- **Text-box overlaps:** Axis-aligned bounding-box overlaps between distinct `<text>` elements (using estimated glyph widths; ignores `<defs>` and sibling `<tspan>` elements).
- **Proper edge crossings:** Reuses `archify/renderers/shared/route-crossings.mjs` (`prepareCrossingPath`, `visibleCrossings`) on parsed SVG path/line/polyline commands; cubic Bezier and arc commands are flattened to polylines so Graphviz, Mermaid, and PlantUML curves are measured consistently.
- **Canvas utilization & clipping:** Content bbox coverage ratio and count of visible text elements extending past the viewBox.
- **Wall-clock render duration & SVG size:** Measured end-to-end per CLI invocation.

## Honest Trade-Offs

- **Mermaid wins on native embedding & authoring speed:** Supported natively in GitHub, GitLab, Notion, and Markdown viewers with zero external build step.
- **D2 wins on clean text-first ergonomics & styling:** Concise declarative syntax with built-in SQL tables, themes, and pluggable layout engines (`dagre`, `elk`, `tala`).
- **Graphviz (`dot`) wins on massive graph throughput:** Native C layout engine processes very large graphs in milliseconds.
- **PlantUML wins on broad UML coverage & enterprise maturity:** Decades of tooling for sequence, class, C4, activity, component, and ERD diagrams.
- **Archify focuses on deterministic engineering readability & review artifacts:** Schema-validated structured IR with explicit orthogonal corridor/label clearance checks, embedded fonts, interactive Viewer HTML, offline `.excalidraw` export, and PR diff/Story packs — at the cost of more verbose JSON input and stricter layout validation.

## Verification

```sh
node --test test/cross-tool-benchmark.test.mjs
```
