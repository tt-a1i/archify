# Cross-Tool Diagram Benchmark Report

- **Generated at:** 2026-12-19T17:23:38.273Z
- **Git commit:** `cb1f913b8`
- **Runtime:** Node v22.23.3 (darwin/arm64)
- **Tasks evaluated:** 12 (archify, mermaid, d2, graphviz, plantuml)

> **Honesty notice:** This report records only commands actually executed in this environment. Missing external renderers (`mmdc`, `d2`, `dot`, `plantuml`) are marked `skipped` — never estimated or fabricated. Run the included `benchmarks/cross-tool/Dockerfile` for a complete 5-tool comparison.

## Tool Availability & Summary

| Tool | Status | Version | Passed | Equivalence | Avg Render (ms) | Avg Crossings | Avg Text Overlaps | Avg Min Font @1440×900 | Avg Clipping | Avg Util. |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| archify | ok | archify 3.4.1-dev.1 | 12/12 | 12/12 | 896.15 | 0.17 | 0 | 10px | 0 | 0.77 |
| mermaid | skipped (not installed) | — | 0/12 | 12/12 | — | — | — | — | — | — |
| d2 | skipped (not installed) | — | 0/12 | 12/12 | — | — | — | — | — | — |
| graphviz | skipped (not installed) | — | 0/12 | 12/12 | — | — | — | — | — | — |
| plantuml | skipped (not installed) | — | 0/12 | 12/12 | — | — | — | — | — | — |

## Per-Task Measurements (Executed Tools Only)

| Task | Family | Tier | Nodes/Edges | Tool | Status | Equiv | Render (ms) | ViewBox | Crossings | Text Overlaps | Min Font @1440 | Min Font @1280 | Clips |
| --- | --- | --- | ---: | --- | --- | --- | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| checkout-retry-loop | workflow | hard | 12/15 | archify | ok | pass | 1097.89 | 1181×528 | 0 | 0 | 8.13px | 7.32px | 0 |
| cicd-release-delivery | workflow | medium | 8/9 | archify | ok | pass | 911.6 | 1247×528 | 0 | 0 | 7.7px | 6.93px | 0 |
| k8s-ingress-path | architecture | easy | 7/7 | archify | ok | pass | 1502.88 | 789×408 | 0 | 0 | 16.22px | 14.51px | 0 |
| kafka-retry-dlq | dataflow | hard | 8/9 | archify | ok | pass | 635.46 | 1180×620 | 1 | 0 | 8.68px | 7.64px | 0 |
| microservice-incident-escalation | architecture | hard | 8/10 | archify | ok | pass | 2302.92 | 474×984 | 0 | 0 | 7.32px | 6.02px | 0 |
| multi-agent-orchestration | workflow | hard | 9/11 | archify | ok | pass | 854.25 | 1050×528 | 0 | 0 | 9.14px | 8.23px | 0 |
| oauth2-pkce-sequence | sequence | medium | 5/10 | archify | ok | pass | 573.66 | 1080×620 | 0 | 0 | 8.13px | 6.68px | 0 |
| order-payment-refund | lifecycle | medium | 8/11 | archify | ok | pass | 618.77 | 936×500 | 0 | 0 | 13.68px | 11.84px | 0 |
| rag-pipeline | dataflow | medium | 8/8 | archify | ok | pass | 515.78 | 1180×620 | 1 | 0 | 8.68px | 7.64px | 0 |
| rate-limiter-state | lifecycle | easy | 6/8 | archify | ok | pass | 469.07 | 1031×368 | 0 | 0 | 12.42px | 11.17px | 0 |
| redis-cache-aside | sequence | easy | 4/9 | archify | ok | pass | 650.92 | 1080×620 | 0 | 0 | 8.13px | 6.68px | 0 |
| saas-tenancy-erd | erd | medium | 6/6 | archify | ok | pass | 620.54 | 976×354 | 0 | 0 | 11.8px | 10.62px | 0 |

## Skipped Tools (Reproduce via Docker)

The following tools were not installed in this environment and were skipped: `mermaid`, `d2`, `graphviz`, `plantuml`.

```sh
docker build -f benchmarks/cross-tool/Dockerfile -t archify-cross-tool-bench .
docker run --rm -v "$PWD/benchmarks/cross-tool/results:/out" archify-cross-tool-bench --tools all --out /out
```

## Honest Trade-Offs

- **Mermaid wins on native embedding & zero-step authoring:** GitHub, GitLab, Notion, and Markdown renderers display Mermaid natively without external tooling, and hand-typing a 5-node flowchart takes seconds.
- **D2 wins on concise text-first authoring & styling flexibility:** Clean declarative syntax with built-in SQL tables, containers, themes, and pluggable layout engines (`dagre`, `elk`, `tala`).
- **Graphviz (`dot`) wins on raw throughput & massive graphs:** Native C layout engine renders hundreds or thousands of nodes in milliseconds with decades of proven hierarchical graph algorithms.
- **PlantUML wins on broad UML coverage & ecosystem maturity:** Established support for sequence, class, component, activity, C4, and ERD diagrams across enterprise docs and IDE plugins.
- **Archify targets deterministic engineering readability & interactive review artifacts:** Schema-validated structured IR with explicit orthogonal corridor/label clearance checks, embedded fonts, interactive Viewer HTML, offline `.excalidraw` export, and Story/PR diff packs — at the cost of a heavier JSON source and stricter layout constraints.

## Methodology Limits

- Static SVG evaluation in `evaluate-svg.mjs` estimates glyph bounding boxes without a headless browser. Use `benchmarks/diagram-quality/browser.mjs` when pixel-exact DOM/paint occlusion checks are required.
- Crossing detection reuses `archify/renderers/shared/route-crossings.mjs`; cubic Bezier and arc commands emitted by Mermaid, Graphviz, and PlantUML are flattened to polylines before intersection testing.
- Single-run wall-clock render times include CLI startup overhead (e.g., Node startup for Archify, JVM startup for PlantUML, headless Chromium startup for Mermaid CLI).
