# Cross-Tool Diagram Benchmark Report

- **Generated at:** 2026-12-23T13:28:22.468Z
- **Git commit:** `unknown`
- **Runtime:** Node v22.14.0 (linux/arm64)
- **Tasks evaluated:** 12 (archify, mermaid, d2, graphviz, plantuml)

> **Honesty notice:** This report records only commands actually executed in this environment. Missing external renderers (`mmdc`, `d2`, `dot`, `plantuml`) are marked `skipped` — never estimated or fabricated. Check out `dev` (or `origin/dev@f014257c4`, where `benchmarks/cross-tool/Dockerfile` and runner harness live) to reproduce the complete 5-tool comparison; `main` carries only these captured result artifacts.

## Tool Availability & Summary

| Tool | Status | Version | Passed | Equivalence | Avg Render (ms) | Avg Crossings | Avg Text Overlaps | Avg Min Font @1440×900 | Avg Clipping | Avg Util. |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| archify | ok | archify 3.4.1-dev.1 | 12/12 | 12/12 | 570.17 | 0.17 | 0 | 10px | 0 | 0.77 |
| mermaid | ok | 11.4.2 | 12/12 | 12/12 | 1936.75 | 0.33 | 0 | 11.63px | 0.5 | 0.94 |
| d2 | ok | v0.6.9 | 12/12 | 12/12 | 99.02 | 0.33 | 0.33 | 8.88px | 0 | 0.51 |
| graphviz | ok | dot - graphviz version 2.43.0 (0) | 12/12 | 12/12 | 13.42 | 0.58 | 1.25 | 12.98px | 0 | 0.92 |
| plantuml | ok | PlantUML version 1.2025.0 (Tue Jan 07 17:35:36 UTC 2025) | 12/12 | 12/12 | 543.95 | 0 | 0.08 | 12.52px | 0.08 | 0.9 |

## Per-Task Measurements (Executed Tools Only)

| Task | Family | Tier | Nodes/Edges | Tool | Status | Equiv | Render (ms) | ViewBox | Crossings | Text Overlaps | Min Font @1440 | Min Font @1280 | Clips |
| --- | --- | --- | ---: | --- | --- | --- | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| checkout-retry-loop | workflow | hard | 12/15 | archify | ok | pass | 742.84 | 1181×528 | 0 | 0 | 8.13px | 7.32px | 0 |
| checkout-retry-loop | workflow | hard | 12/15 | mermaid | ok | pass | 2147.82 | 2997.71×633.5 | 1 | 0 | 5.98px | 5.38px | 1 |
| checkout-retry-loop | workflow | hard | 12/15 | d2 | ok | pass | 155.86 | 3483×535 | 2 | 0 | 5.88px | 5.29px | 0 |
| checkout-retry-loop | workflow | hard | 12/15 | graphviz | ok | pass | 14.83 | 1259×294 | 5 | 1 | 10.17px | 9.15px | 0 |
| checkout-retry-loop | workflow | hard | 12/15 | plantuml | ok | pass | 653.08 | 2334×383 | 0 | 0 | 7.13px | 6.42px | 0 |
| cicd-release-delivery | workflow | medium | 8/9 | archify | ok | pass | 530.82 | 1247×528 | 0 | 0 | 7.7px | 6.93px | 0 |
| cicd-release-delivery | workflow | medium | 8/9 | mermaid | ok | pass | 1893.39 | 2412.98×196.75 | 0 | 0 | 7.43px | 6.68px | 3 |
| cicd-release-delivery | workflow | medium | 8/9 | d2 | ok | pass | 99.89 | 2827×327 | 0 | 0 | 7.24px | 6.52px | 0 |
| cicd-release-delivery | workflow | medium | 8/9 | graphviz | ok | pass | 13.9 | 1003×206 | 0 | 0 | 12.76px | 11.49px | 0 |
| cicd-release-delivery | workflow | medium | 8/9 | plantuml | ok | pass | 548.61 | 1836×137 | 0 | 0 | 9.06px | 8.16px | 0 |
| k8s-ingress-path | architecture | easy | 7/7 | archify | ok | pass | 737.79 | 789×408 | 0 | 0 | 16.22px | 14.51px | 0 |
| k8s-ingress-path | architecture | easy | 7/7 | mermaid | ok | pass | 1903.75 | 1629.59×178 | 0 | 0 | 11px | 9.9px | 0 |
| k8s-ingress-path | architecture | easy | 7/7 | d2 | ok | pass | 84.61 | 2011×397 | 0 | 0 | 10.18px | 9.17px | 0 |
| k8s-ingress-path | architecture | easy | 7/7 | graphviz | ok | pass | 12.6 | 1118×98 | 0 | 0 | 11.45px | 10.3px | 0 |
| k8s-ingress-path | architecture | easy | 7/7 | plantuml | ok | pass | 495.11 | 1314×180 | 0 | 0 | 12.66px | 11.4px | 0 |
| kafka-retry-dlq | dataflow | hard | 8/9 | archify | ok | pass | 358.61 | 1180×620 | 1 | 0 | 8.68px | 7.64px | 0 |
| kafka-retry-dlq | dataflow | hard | 8/9 | mermaid | ok | pass | 1943.46 | 2003.3×230 | 0 | 0 | 8.95px | 8.05px | 0 |
| kafka-retry-dlq | dataflow | hard | 8/9 | d2 | ok | pass | 97.28 | 2587×451 | 0 | 0 | 7.92px | 7.12px | 0 |
| kafka-retry-dlq | dataflow | hard | 8/9 | graphviz | ok | pass | 11.94 | 1411×129 | 0 | 0 | 9.07px | 8.16px | 0 |
| kafka-retry-dlq | dataflow | hard | 8/9 | plantuml | ok | pass | 485.34 | 1654×223 | 0 | 0 | 10.06px | 9.05px | 0 |
| microservice-incident-escalation | architecture | hard | 8/10 | archify | ok | pass | 1871.04 | 474×984 | 0 | 0 | 7.32px | 6.02px | 0 |
| microservice-incident-escalation | architecture | hard | 8/10 | mermaid | ok | pass | 1936.18 | 2297.51×212.5 | 1 | 0 | 7.8px | 7.02px | 1 |
| microservice-incident-escalation | architecture | hard | 8/10 | d2 | ok | pass | 110.35 | 2970×423 | 1 | 0 | 6.9px | 6.21px | 0 |
| microservice-incident-escalation | architecture | hard | 8/10 | graphviz | ok | pass | 12.44 | 1583×114 | 0 | 0 | 8.09px | 7.28px | 0 |
| microservice-incident-escalation | architecture | hard | 8/10 | plantuml | ok | pass | 539.35 | 1863×216 | 0 | 0 | 8.93px | 8.04px | 0 |
| multi-agent-orchestration | workflow | hard | 9/11 | archify | ok | pass | 549.68 | 1050×528 | 0 | 0 | 9.14px | 8.23px | 0 |
| multi-agent-orchestration | workflow | hard | 9/11 | mermaid | ok | pass | 1937.48 | 2534.59×489.5 | 1 | 0 | 7.07px | 6.36px | 1 |
| multi-agent-orchestration | workflow | hard | 9/11 | d2 | ok | pass | 117.54 | 2918×383 | 0 | 0 | 7.02px | 6.32px | 0 |
| multi-agent-orchestration | workflow | hard | 9/11 | graphviz | ok | pass | 16.44 | 559×427 | 1 | 2 | 16.86px | 13.86px | 0 |
| multi-agent-orchestration | workflow | hard | 9/11 | plantuml | ok | pass | 534.28 | 1933×201 | 0 | 0 | 8.61px | 7.75px | 0 |
| oauth2-pkce-sequence | sequence | medium | 5/10 | archify | ok | pass | 326.19 | 1080×620 | 0 | 0 | 8.13px | 6.68px | 0 |
| oauth2-pkce-sequence | sequence | medium | 5/10 | mermaid | ok | pass | 1831.95 | 1058×621 | 0 | 0 | 18.55px | 15.25px | 0 |
| oauth2-pkce-sequence | sequence | medium | 5/10 | d2 | ok | pass | 44.4 | 1055×1228 | 0 | 0 | 9.38px | 7.71px | 0 |
| oauth2-pkce-sequence | sequence | medium | 5/10 | graphviz | ok | pass | 14.52 | 611×219.31 | 0 | 0 | 20.95px | 18.85px | 0 |
| oauth2-pkce-sequence | sequence | medium | 5/10 | plantuml | ok | pass | 550.58 | 615×454 | 0 | 0 | 20.62px | 16.95px | 0 |
| order-payment-refund | lifecycle | medium | 8/11 | archify | ok | pass | 346.16 | 936×500 | 0 | 0 | 13.68px | 11.84px | 0 |
| order-payment-refund | lifecycle | medium | 8/11 | mermaid | ok | pass | 1949.49 | 433.75×722 | 0 | 0 | 13.96px | 11.48px | 0 |
| order-payment-refund | lifecycle | medium | 8/11 | d2 | ok | pass | 148.19 | 2271×436 | 0 | 0 | 9.02px | 8.12px | 0 |
| order-payment-refund | lifecycle | medium | 8/11 | graphviz | ok | pass | 14.42 | 1299.13×133 | 0 | 0 | 9.85px | 8.87px | 0 |
| order-payment-refund | lifecycle | medium | 8/11 | plantuml | ok | pass | 577.33 | 464×877 | 0 | 0 | 10.67px | 8.78px | 0 |
| rag-pipeline | dataflow | medium | 8/8 | archify | ok | pass | 348.17 | 1180×620 | 1 | 0 | 8.68px | 7.64px | 0 |
| rag-pipeline | dataflow | medium | 8/8 | mermaid | ok | pass | 1937.49 | 1973.84×174 | 0 | 0 | 9.08px | 8.17px | 0 |
| rag-pipeline | dataflow | medium | 8/8 | d2 | ok | pass | 100.2 | 2505×394 | 0 | 0 | 8.18px | 7.36px | 0 |
| rag-pipeline | dataflow | medium | 8/8 | graphviz | ok | pass | 12.71 | 1377×104 | 0 | 0 | 9.3px | 8.37px | 0 |
| rag-pipeline | dataflow | medium | 8/8 | plantuml | ok | pass | 523.38 | 1609×187 | 0 | 0 | 10.34px | 9.31px | 0 |
| rate-limiter-state | lifecycle | easy | 6/8 | archify | ok | pass | 336.67 | 1031×368 | 0 | 0 | 12.42px | 11.17px | 0 |
| rate-limiter-state | lifecycle | easy | 6/8 | mermaid | ok | pass | 1952.99 | 330.82×611 | 0 | 0 | 16.5px | 13.56px | 0 |
| rate-limiter-state | lifecycle | easy | 6/8 | d2 | ok | pass | 98.25 | 2006×381 | 0 | 0 | 10.21px | 9.19px | 0 |
| rate-limiter-state | lifecycle | easy | 6/8 | graphviz | ok | pass | 12.38 | 1147.54×98.2 | 0 | 0 | 11.15px | 10.04px | 0 |
| rate-limiter-state | lifecycle | easy | 6/8 | plantuml | ok | pass | 555.53 | 358×748 | 0 | 1 | 12.51px | 10.29px | 0 |
| redis-cache-aside | sequence | easy | 4/9 | archify | ok | pass | 334.16 | 1080×620 | 0 | 0 | 8.13px | 6.68px | 0 |
| redis-cache-aside | sequence | easy | 4/9 | mermaid | ok | pass | 1877.33 | 850×569 | 0 | 0 | 20.25px | 16.65px | 0 |
| redis-cache-aside | sequence | easy | 4/9 | d2 | ok | pass | 43.59 | 805×1138 | 0 | 0 | 10.12px | 8.32px | 0 |
| redis-cache-aside | sequence | easy | 4/9 | graphviz | ok | pass | 12.22 | 538×176 | 0 | 0 | 23.79px | 21.41px | 0 |
| redis-cache-aside | sequence | easy | 4/9 | plantuml | ok | pass | 493.7 | 409×422 | 0 | 0 | 22.18px | 18.24px | 0 |
| saas-tenancy-erd | erd | medium | 6/6 | archify | ok | pass | 359.92 | 976×354 | 0 | 0 | 11.8px | 10.62px | 0 |
| saas-tenancy-erd | erd | medium | 6/6 | mermaid | ok | pass | 1929.71 | 1144.57×773.75 | 1 | 0 | 13.03px | 10.71px | 0 |
| saas-tenancy-erd | erd | medium | 6/6 | d2 | ok | pass | 88.05 | 1354×795 | 1 | 4 | 14.49px | 11.91px | 0 |
| saas-tenancy-erd | erd | medium | 6/6 | graphviz | ok | pass | 12.64 | 1044×220.5 | 1 | 12 | 12.26px | 11.03px | 0 |
| saas-tenancy-erd | erd | medium | 6/6 | plantuml | ok | pass | 571.09 | 518×537 | 0 | 0 | 17.43px | 14.33px | 1 |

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
