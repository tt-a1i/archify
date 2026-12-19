# Archify Roadmap

The current development line is `v3.4.1-dev.1`. Published changes are recorded in [CHANGELOG.md](CHANGELOG.md), which is the single owner for delivered feature history. This file owns architectural direction, retained rationale, and explicitly declined ideas.

## Delivered work

- [2.14.0](CHANGELOG.md#2140--2026-08-11) records desktop visual checks and Viewer changes. Measurements and screenshots still require human review.
- [2.13.0](CHANGELOG.md#2130--2026-08-03) covers exact-ID comparisons, deployment ownership, onboarding and repair receipts.
- [2.12.0](CHANGELOG.md#2120--2026-07-23) covers verified delivery, preview, routing, sharing and Story interactions. Reader state stays separate from canonical exports.

Three design reviews and the [failed Mermaid layout experiment](experiments/v3-mermaid-validation/RESULT.md) shaped the direction below on 2026-04-16.

---

## JSON IR for coordinate stability

### What

Archify uses JSON intermediate representations to capture each diagram's semantic graph and layout inputs so the agent can make targeted source edits. Renderers compute geometry from mode-specific inputs and honor supported geometry controls. Some modes still require logical positions, such as Workflow columns and Data Flow stages. For Mermaid input, the agent reads the source and authors typed JSON.

### Historical rationale (v3.0)

Three independent reviews converged on:

1. **Auto-layout (dagre / elk-js) is a dead end for archify.** The aesthetic — Auth Provider floating outside the AWS region, S3 deliberately below CloudFront to imply a serving relationship, security-group boundary at exact 30/50 padding, summary cards, legend nested into dead space — *is* the layout decisions. Stripping the human (or Claude) out of layout strips the product of its differentiator. Dagre output of a typical 8-node graph is a uniform rectangular grid; CSS-skinning it gets you only ~30% of the way from "stock Mermaid" to "archify hand-placed."

2. **"Prettier Mermaid renderer" is already taken.** [lukilabs/beautiful-mermaid](https://github.com/lukilabs/beautiful-mermaid) ships 15 themes (Tokyo Night, Catppuccin, Nord, Dracula…) with 8.1k stars and is growing fast. Mermaid 11.14 itself added Neo / Redux themes + ELK layout + Hand Drawn look. Competing as "the prettier Mermaid library" is uphill. Archify's real moat is *information architecture* (semantic colors per technology, security boundaries, summary cards, deliberate spatial narrative), not just "prettier CSS on top of Mermaid".

3. **JSON beats YAML as the IR format.** LLM-generated YAML has a high "looks right, parses wrong" failure rate due to whitespace sensitivity, and the inline-flow `pos: [40, 80]` / `sublabel: "Redis :6379"` patterns hit YAML quoting gotchas. JSON has unambiguous parsing, native browser `JSON.parse`, mature JSON Schema validation, and is human-readable enough for `git diff`.

### Architecture

```
Mermaid or direct request → Agent → Typed JSON → Renderer → Archify HTML
                                                               └→ Viewer exports
```

The agent captures architectural meaning in typed JSON and supplies layout controls when the diagram needs them.

### IR shape

```json
{
  "schema_version": 1,
  "diagram_type": "architecture",
  "meta": {
    "title": "Agent observability",
    "output": "agent-observability.html"
  },
  "layout": { "mode": "auto" },
  "components": [
    { "id": "claude_code", "type": "external", "label": "Claude Code" },
    { "id": "agmon_emit", "type": "backend", "label": "agmon emit" }
  ],
  "connections": [
    {
      "from": "claude_code",
      "to": "agmon_emit",
      "label": "hooks (stdin)",
      "variant": "default"
    }
  ]
}
```

With `layout.mode: "auto"`, Architecture computes positions for components that omit `pos`. The typed modes use mode-specific arrays such as Workflow lanes/nodes/edges, Sequence participants/messages, Data Flow stages/nodes/flows, Lifecycle mainPath/states/transitions, ERD entities/relationships, Class types/relationships, Tree nodes, Timeline events, and Waterfall spans. The shared HTML template provides theme switching and export controls.

The renderer validates each input against its mode's JSON Schema. See the [schema reference](archify/schemas/README.md#schema_version-policy) for the supported versions.

### Historical phasing (v3.0, post-experiment)

| Phase | Deliverable | Target |
|---|---|---|
| ~~**Validate**~~ | ~~Original 5-Mermaid blind-rate experiment; 3 licensed inputs retained~~ | **DONE — FAILED** (see below) |
| **P0** | JSON IR + JSON Schema validator + `schema_version` enforcement | **DONE** — shipped for architecture, workflow, sequence, dataflow, and lifecycle, enforced at runtime via ajv |
| **P0.5** | Pure-JS renderers take IR → HTML using the existing template. Coordinates required (no auto-layout). | **DONE** — architecture, workflow, sequence, data-flow, and lifecycle renderers ship in `archify/renderers/` |
| ~~**P1**~~ | ~~Mermaid flowchart parser → IR~~ | **KILLED** — experiment showed auto-layout + CSS is not enough |
| **P2** | Updated SKILL.md teaching Claude to accept Mermaid as input and lay out from scratch (prompt engineering, no parser) | **DONE — 2026-06-11** — implemented in SKILL.md's "Mermaid as an Input Dialect" section |
| ~~**P3**~~ | ~~End-to-end parser pipeline~~ | **KILLED** |
| ~~**P4**~~ | ~~IR → Mermaid output + C4 input~~ | **KILLED** |

### Validation experiment — FAILED (2026-04-16)

The experiment tested whether auto-layout (dagre) + archify CSS (version B) looked meaningfully better than stock Mermaid (version A). The original run rendered five real-world Mermaid flowcharts in three versions (A/B/C), randomized them, and had the project owner blind-rate them. On 2026-09-01, two inputs and their derivatives were removed because their repositories did not provide verifiable redistribution licenses; the current tree retains three inputs and nine screenshots, so the original five-input run is no longer fully reproducible from HEAD.

**Result:** Owner rated C (archify hand-placed) as good-looking; A and B as both not good-looking. B was not meaningfully better than A. Both pass criteria failed. Full data in `experiments/v3-mermaid-validation/RESULT.md`.

**Takeaway:** archify's aesthetic moat is in Claude's layout judgment (semantic grouping, deliberate spacing, asymmetric placement), not in its CSS. Any path that removes Claude from the layout loop (auto-layout, parser pipeline) strips the product of its differentiator.

### Current status

- The shared viewer starts at `READ` at the default 100% scale, reveals authored fine detail at `FULL` (175%), and falls back to `MAP` below 100%. Semantic interactions override scale only for their exact matches, while print and canonical exports stay complete.
- Ten native renderers ship under `archify/renderers/`: Architecture, Workflow, Sequence, Data Flow, Lifecycle, ERD, Class, Tree, Timeline, and Waterfall.
- Each diagram mode's supported schema versions are documented in `archify/schemas/README.md`. The Skill ships the dependency-free standalone validators generated with Ajv.
- `SKILL.md` documents Mermaid as an accepted input dialect through prompt engineering, not a parser.
- [Repository authoring](archify/references/repository-authoring.md) uses `draft` to collect committed evidence and `build` to compile and check a reviewed patch. [Code Analysis](archify/modules/code-analysis/docs/LANGUAGE-REFERENCE.md#capability-matrix) also supports Kotlin extraction, complexity and lexical calls.
- The Viewer has eight visual presets, 49 visible semantic icons (plus `none`), optional Direct Edit and offline `.excalidraw` export. Standalone SVG and the SVG used for raster exports embed licensed JetBrains Mono and Excalifont subsets. [Story](archify/references/story-authoring.md) can export editable PowerPoint slides and video at integer frame rates from 1 to 120 fps.
- Generated artifacts expose a factual Diagram Guide over the current artifact's nodes, relationships, actions, and shortcuts; stable node identities; optional authored relationship identities with shareable `#relation=` links; a fine-pointer/keyboard Intent Trace that previews one-hop traffic before commitment; Direct Relationship Pin with one accessible target per exact authored relationship; a deterministic two-endpoint Route Probe with searchable valid sources, reachable destinations with hop previews, shareable shortest directed routes, and a finite inspectable Route Journey; searchable node navigation; keyboard-accessible one-hop focus with Semantic Passport context and a copyable deep link; a runtime-built Semantic Radar with live viewport state and stable-ID node activation; a viewport-filling Presentation Stage; Semantic Camera; bounded pan/zoom; and canonical export isolation. The [Proof Lab](https://archify.si/gallery) links to the checked-in examples and their validation receipts.

The following pilot sections retain their original v3.0 scope and constraints as historical rationale. Current renderers have since added automatic layout, so their statements about required coordinates or fully manual placement do not describe the current product.

### Workflow renderer pilot (2026-04-24)

Workflow diagrams became the first concrete test of typed diagram renderers inside Archify. The pilot uses a dedicated `diagram_type: "workflow"` JSON IR with lanes, semantic nodes, anchored edges, route presets, and validation checks for common visual failures such as overlapping nodes, labels on short links, unreadable arrow lengths, and legends outside the viewBox.

This does not reverse the anti-auto-layout decision above. The workflow renderer is intentionally a constrained layout assistant, not a generic graph layout engine: lanes and columns provide stability, while Claude still chooses the semantic grouping, lane order, route intent, labels, and summary cards.

### Sequence renderer pilot (2026-04-24)

Sequence diagrams became the second typed renderer pilot. They use `diagram_type: "sequence"` JSON with participants, time segments, messages, activations, and summary cards. The goal is to explain API call chains, request lifecycles, auth checks, cache fallback, async trace/logging, and return paths with Archify's theme/export shell.

Like workflow, sequence is not a generic auto-layout target. The renderer enforces readable spacing and semantic styling, while Claude still decides which participants matter, how the story is grouped, which messages deserve labels, and which return/async paths should stay quiet.

### Data-flow renderer pilot (2026-04-24)

Data-flow diagrams became the third typed renderer pilot. They use `diagram_type: "dataflow"` JSON with lifecycle stages, semantic nodes, labeled data flows, optional classifications, and summary cards. The goal is to explain analytics pipelines, ETL/ELT, PII isolation, governance boundaries, warehouse sync, derived features, and downstream consumers.

Like workflow and sequence, data-flow is not a generic graph layout engine. The renderer provides stable stage/row placement and validation checks, while Claude still decides which data assets matter, where sensitive boundaries should appear, which paths are primary, and which batch or restricted joins should stay visually secondary.

### Lifecycle renderer pilot (2026-04-24)

Lifecycle diagrams became the fourth typed renderer pilot. They use `diagram_type: "lifecycle"` JSON with lanes, states, semantic state types, routed transitions, transition labels, and summary cards. The goal is to explain state machines for agent runs, tasks, orders, deployments, subscriptions, incident tickets, retries, wait states, cancellation, timeout, and terminal outcomes.

Like the other typed renderers, lifecycle is deliberately constrained rather than fully automatic. The renderer gives stable lane/column placement and validation checks, while Claude still decides which states are worth showing, which transitions should be labeled, and how to separate happy path, waits, and exception recovery.

---

## Not planned

Each item below was considered and explicitly declined. Listed so issue submitters can find prior decision context.

| Idea | Why not |
|---|---|
| **`?exportScale=N` URL parameter** | v2.3 explicitly removed the scale selector because it encouraged users to pick a soft output. Re-adding it — even as URL-only with no UI — is a back door to the same footgun. Users needing smaller raster files can resize externally. |
| **Color-blind-safe palette (Okabe-Ito)** | Maintenance burden — every new component class needs a CB variant — outweighs adoption. The CSS-variable system means downstream forks can roll their own palette in ~30 lines without an upstream change. |
| **gzip+base64 share links** | Requires a long-running hosted decoder page, opens an XSS-via-share-link vector that's hard to fully close even with a separate hostname, and bumps URL length limits on realistic diagrams. The "send a single HTML file" workflow is already friction-free. |
| **Replacing authored layout with generic dagre / elk-js layout** | The v3.0 reviews cited the importance of hand-placed geometry to Archify's visual style. Current renderers support mode-specific automatic placement with authored layout controls. |
| **YAML as the IR format** | LLM-generated YAML has a high "looks right, parses wrong" failure rate due to whitespace sensitivity. JSON is unambiguous, has native browser support, and is sufficient for `git diff` readability. |
| **Mermaid flowchart parser + dagre auto-layout** | Validation experiment (2026-04-16) conclusively showed that auto-layout + archify CSS is not meaningfully better than stock Mermaid. Layout IS the product; removing Claude from the loop strips the differentiator. Mermaid input is instead handled via SKILL.md prompt engineering. |
| **General-purpose graph IR adoption** (Cytoscape JSON / GraphViz DOT / GraphML / Mermaid AST / D2 / C4 DSL) | Each evaluated against archify's actual requirement: hybrid of graph topology + visual layout + non-graph metadata (cards, footer, region boundaries). None covers all three cleanly; the wrappers needed amount to inventing a custom schema anyway. |
| **General-purpose WYSIWYG drawing suite** | Optional [Direct Edit](viewer/README.md#direct-edit) (`Shift+E`) lets readers adjust text, styling and supported node positions and save a JSON patch. The authored source remains separate. |
| **General-purpose diagram diff in every Viewer** | `compare architecture` already generates a dedicated Before / Delta / After review for two Architecture inputs. |
| **Dedicated PDF export button for native diagrams** | `Cmd+P → Save as PDF` already produces clean output via the v2.2 print stylesheet. No need for a dedicated button. |
| **Dedicated mobile product surface** | Archify is optimized for desktop technical reading, presentation, documentation embeds, and export. Small screens keep a contained basic fallback, but mobile-specific interaction density and layout work are not product acceptance gates. |
