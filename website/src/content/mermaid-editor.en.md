## Why this is not another Dagre skin

Most online Mermaid converters run `mermaid.js` + Dagre and only restyle the boxes. That keeps the exact same crossing lines, cramped loopbacks, and overlapping labels whenever a workflow grows past a handful of nodes.

This editor takes the opposite path: a zero-dependency JavaScript parser translates your Mermaid subset directly into **Archify's typed JSON IR**, then **Archify's native deterministic layout and routing engine** runs right in your browser to compute lanes, orthogonal routes, return channels, and clean label placement. Nothing is sent to a server.

## Supported Mermaid syntax in the browser

| Mermaid Diagram Type | Archify Native Engine | Supported Syntax |
| --- | --- | --- |
| `flowchart` / `graph` (`LR`, `RL`, `TD`, `TB`, `BT`) | `workflow` (`layout.mode: "auto"`) | `subgraph ... end` (lanes), node shapes `[]`, `()`, `([])`, `[[]]`, `[()]`, `{}`, `{{}}`, `(())`, `>]`, edges `-->`, `-.->`, `==>`, `-- label -->`, `-->\|label\|`, chained arrows, `A & B --> C`, `%%` comments |
| `sequenceDiagram` | `sequence` | `participant` / `actor`, `as` aliases, `->>`, `-->>`, `->`, `-->`, `-x`, `+`/`-` activations, `alt`/`else`/`opt`/`loop`/`par`/`critical`/`break` blocks, `title`, `%%` comments |
| `stateDiagram-v2` / `stateDiagram` | `lifecycle` | `[*]` start & end states, `state "Label" as id`, `A --> B : label`, state descriptions `id : note`, automatic main-path step numbering, `%%` comments |
| `erDiagram` | `erd` | Entity attribute blocks (`PK`, `FK`, `UK`, parameterized types), crow's-foot cardinalities (`\|\|`, `\|o`, `o\|`, `}\|`, `\|{`, `}o`, `o{`), identifying `--` & non-identifying `..` links, automatic FK `references` inference, `%%` comments |
| `classDiagram` | `class` | Stereotypes (`<<interface>>`, `<<abstract>>`, `<<enum>>`, `<<record>>`), visibility (`+`, `-`, `#`, `~`), static `$` / abstract `*` members, inheritance `<\|--`, realization `<\|..`, composition `*--`, aggregation `o--`, association `-->`, dependency `..>`, `%%` comments |
| `timeline` | `timeline` | `title`, `section` lanes, date-only `YYYY-MM-DD` milestones and ISO timestamps, coarse periods (`YYYY`, `YYYY-MM`, `Q1 2026`, `Jan 2026`), continuation `: event` lines, automatic event kind styling |

Unsupported Mermaid headers (`gantt`, `pie`, `mindmap`, `gitGraph`, `journey`, `C4`) return a clear diagnostic telling you what works in the browser versus the full Archify Agent Skill. Styling directives (`classDef`, `style`, `linkStyle`) are ignored with a note because Archify applies deterministic presets instead.

## Browser editor vs full Archify Agent Skill

| Capability | Browser `/mermaid-editor` | Full Archify Agent Skill (Apache-2.0) |
| --- | --- | --- |
| Zero install, runs 100% locally in browser | Yes | Local Node.js CLI via Claude Code, Codex, Cursor, or OpenCode |
| Diagram types | 6 (`workflow`, `sequence`, `lifecycle`, `erd`, `class`, `timeline`) | All 10 native types (`architecture`, `workflow`, `sequence`, `dataflow`, `lifecycle`, `erd`, `class`, `tree`, `timeline`, `waterfall`) |
| Visual presets | All 8 presets (4 engineering + 4 hand-drawn) | All 8 presets + 10 bundled Viewer locales |
| Export formats | Standalone offline editable `.html` (`Shift+E`), `.svg`, `.excalidraw`, Archify JSON IR | Offline interactive HTML, `.svg`, `.excalidraw`, CLI-only editable `.pptx` Story decks, Story video export |
| Source-backed codebase maps & PR diffs | Not included | 8-language static Code Analysis & `archify-action` CI drift checks |
| Offline `Shift+E` Direct Edit | Live in browser (`movable` drag for `workflow`/`lifecycle`; `labels` mode for `sequence`) | Built into every generated standalone HTML & Gallery demo: 7 `movable` types with magnetic guides; `sequence`/`timeline`/`waterfall` stay in `labels` mode; **Done** keeps edits without overwriting source files, with recoverable local drafts & `.patch.json` export |

## Next steps

Try live `Shift+E` Direct Edit right above in this browser editor (or in any standalone [Gallery demo](gallery.html)), compare when to keep inline Mermaid versus switch on the [Mermaid Alternative guide](mermaid-alternative.html), inspect the reproducible [`v3.3.5 → v3.4.0` replay benchmark](benchmark.html), weigh Archify against draw.io, Excalidraw, and D2 on [Compare](compare.html), or explore [Offline Edit, `.excalidraw` & `.pptx` Export](offline-edit-excalidraw-pptx.html).
