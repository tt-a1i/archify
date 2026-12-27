# Authoring defaults

For fresh drafts, `node bin/archify.mjs guide --draft <type>` summarizes the core checks and schema alongside your type's guidance and example. Add `--json` for the complete [first draft checks](#first-draft-checks), [shared rules](#composition-and-meaning) through [Presentation and modes](#presentation-and-modes), type section, schema and referenced definitions. Frozen inputs need these only for authorized edits.

[Architecture](#architecture) · [Workflow](#workflow) · [Sequence](#sequence) · [Dataflow](#dataflow) · [Lifecycle](#lifecycle) · [ERD](#erd) · [Class](#class) · [Tree](#tree) · [Timeline](#timeline) · [Waterfall](#waterfall)

## First draft checks

**Composition & substance.** Show a complete behavior on canvas with distinct roles, the key guard or failure path and outcome. Use semantic types and short role `sublabel`s where supported. Try 1–3 `cards` if a verified exception, constraint, timing caveat or interpretation helps.

Respect a narrow request. Otherwise trace adjacent responsibilities until the reader can explain the result before opening Focus. Clarify ambiguous nodes, including Sequence participants and Tree files or modules. Choose types by responsibility instead of defaulting everything to `backend`. Keep supporting `detail` and citations on the relevant elements. Add `meta.subtitle` only on request.

- On system overviews, use 1–2 short `cards` when they clarify who initiates a connection, where retries resume or what persists.
- Prefer a space between CJK text and ASCII identifiers (`MCP 服务`, `SQLite 落库`, `POST 请求`).

Compact graphs accept native `cards`, `activations` and explicit message times. Inventory patches omit presentation fields. Use full native JSON and `finalize` for rich cards, precise timing, dense ERDs or representative Tree branches and Class contracts when extraction misses the intended scope.

Write complete JSON with fresh IDs and labels in the reader’s language. Set `meta.locale` explicitly. For Chinese choose `zh-CN` or `zh-TW`. Bare `zh` has no translation. Use a portable relative `.html` path in `meta.output` and the requested `meta.quality_profile` (default `showcase`). Preserve supplied geometry. Otherwise place the semantic macro-grid for Architecture (`layout.mode: "grid"`, `row`/`col`) and Workflow v2 (`lane` + `col`, omitting `layout.mode: "auto"`), and omit pixel positions, sizes, spacing, ports, routes, label offsets and canvas dimensions, even when present in an example. Supply Sequence `y` in native JSON. Compact graphs can infer message times from order. Omit animation, visual presets and legend overrides unless requested or needed for meaning.

Trace defaults with optional features off. Branch actions from the input each reads. Show required links, request and response directions, and guards on the canvas. Test one exception, including in cards. Does one or every input trigger it? Is the limit per call? Check “only” and “always” against bypass flags and alternate callers. For streams, distinguish what is sent immediately, buffered and finally stored. Follow errors through handlers to the caller's result. Omit unverified extras.

For full native repository diagrams include `meta.repository` with a credential-free origin URL and 40-character revision. Put one to three inspected `sources` on each primary element. Cite the owner of each action with repository-relative `path` and `line`. Copy numbers from the pinned file, e.g. `git show <revision>:<path> | nl -ba`. Add `end_line` only for a range whose last line you saw. The end requested from a tool can exceed the file. Use `citations` on relationships with the same reference format. Keep sources off cards. Pass `--repo-root` to `finalize`.

Use the example, type schema and all referenced definitions in `guide --draft <type>`. Resolve Markdown links relative to `references/authoring-defaults.md`. Run `finalize` directly after writing the complete candidate. For [batches](delivery-contract.md#batch-delivery), investigate and write JSON in parallel, then serialize `finalize` and `deliver` per physical HTML output directory.

The text budgets in `guide --draft` and `inspect` are estimates in text units. Keep labels short, counting CJK characters as two units. Preserve the action or guard and put the full condition in the same element’s `detail`. Cite both together.

## Architecture

Start fresh native Architecture with `"layout": {"mode": "grid"}` and integer 0-indexed `row`/`col` in a **landscape** aspect ratio (`cols >= rows`: use **4 cols × 3–4 rows** for 9–15 components so 1440×900 fills ~95% width at ~100% scale; use 3 cols only for compact ≤9-component diagrams with ≤3 rows; never stack 4 rows into 3 columns or sprawl into 5+ columns); in compact `build` patches that omit `layout`, omit `row`/`col`. Mark the primary path `variant: "emphasis"`, and use one `database` node per physical database (list table groups in `sublabel` or `detail`).

- Group components spatially by domain: clients/entry on top or left, core backend as an aligned sub-grid in the center, persistence/storage together in a dedicated right-hand column/region, and workers/subprocesses together along the bottom.
- Choose distinct semantic `icon` values per component role (`frontend`/`globe`, `lock`/`key`/`security`, `server`/`gateway`/`sync`/`terminal`/`backend`, `doc`/`database`/`cache`, `bot`/`person`/`queue`/`cloud`) so neighboring cards of the same `type` never repeat identical default icons. Differentiate process/runtime roles with distinct semantic `type`s (`frontend` for UI, `security` rose on auth/guard/token-verification services, `backend` for core services, `database` for stores/files, `cloud`/`messagebus` for sibling worker/CLI/queue processes inside a worker boundary, reserving `external` for optional or third-party external actors). When using `type: "cloud"` for local CLI or worker processes, set `meta.legend.entries.cloud.label` (e.g. `"CLI 进程"` / `"CLI workers"`) so the legend names them accurately.
- Use `variant: "security"` on auth/authorization/conflict-rejection edges (401/403/409, token/role/sequence guard rejections) and `variant: "dashed"` on async/file-watch/event-push edges so control, async, primary (`emphasis`), and secondary flows are visually distinct.
- Use 2–3 clean, non-overlapping rectangular `boundaries` (`kind: "region"` or `"security-group"`) when genuinely distinct runtime, storage or process domains exist. Leave external actors outside unless they share real isolation or deployment ownership, and wrap a single component only for real isolation such as App Sandbox. Label each branch with the action or condition that distinguishes it.
- Omit pixel and spacing controls (`pos`, `size`, `origin`, `gapX`, `gapY`, `cellW`, `cellH`, `via`, `labelAt`, `meta.viewBox`, boundary `pad`) unless user-supplied; the engine computes exact sizing, spacing and routing. Preserve any supplied geometry as written. For manual positions or a measured conflict, see [Layout and routing](#layout-and-routing).
- Use `layout: {"mode": "auto"}` only as a fallback when no grid is given or for compact graphs (and omit `row`/`col` in `auto` mode).
- Leave adjacent request/reply directions automatic when no required side constraint prevents parallel straight lines. Preserve supplied side pins.
- In a full system overview, trace verified paths end to end (often 10–14 components when the repository has that many distinct roles). Include companion entrypoints such as a CLI or thumbnail extension. Draw key source discovery, return and read-back edges.
- Keep relationship labels to the distinguishing action or guard; move long route paths or extra qualifiers into `detail` so narrow gaps do not split identifiers mid-word.
- Use `backend` or `external` for RPC/MCP servers. Reserve `messagebus` and the `queue` icon for messaging. Keep distinct secondary write paths, static asset delivery, runtime or PTY processes and process boundaries visible. Group helpers with their owners.
- Reserve `variant: "security"` for authentication, authorization, external writes and isolation at trust boundaries. For ordinary internal database reads and writes (e.g. Service → D1) and RPC calls, use `variant: "emphasis"` on the primary path and omit `variant` elsewhere. Draw return and relay arrows (e.g. cloud gateway → tunnel) and show the subprocesses that enforce isolation.

### Deployment ownership

Omit `meta.engineering_profile` for an ordinary system overview. Enable the [engineering profile](authoring-contract.md#engineering-profile-default) only for an explicitly requested production deployment topology, ownership handoff or fail-closed deployment review with known facts.

- With `meta.engineering_profile: "deployment-ownership"`, give every non-external component an owner in `tag` and list its ID in the `wraps` of exactly one `region`.
- Define at least one private `security-group`, keep each group within one region, include every `database` in a group's `wraps`, and name the mechanism in `label` on every crossing of either boundary.

### README diagrams

For a README Architecture diagram, size the layout for the document column. When comparing two passing layouts, open both SVGs at the same column width and follow the requested path. A wide candidate can make its arrow labels smaller even when it removes a bend. Keep the candidate the reader can follow. Put connected components close enough to read their labels together. A long protocol description between two components can force the entire drawing to shrink. Keep the action or payload on its arrow, move supporting detail into an adjacent caption, or put a branch below its owner. Inspect the exported image with the document’s normal width limit. If a reader must enlarge it to follow the primary handoff, revise the arrangement.

## Composition and meaning

For Architecture, default to a system overview led by the main user journey unless the user asks for a narrower mechanism, module map, or deployment topology. Group cooperating roles only when the subsystem name and links preserve control ownership, trust and persistence boundaries, lifecycle behavior and requested distinctions. Use concise sourced notes for optional features that add no distinct path or boundary. Name a deliberately narrower scope in the title.

Keep actions and guards recognizable on the canvas. Use a plain-text `detail` on a node or explicit relationship for the full claim. Readers can search it, open it in Focus, and read it below the diagram in Viewer image exports.

Preserve every requested responsibility, relationship direction, protocol, and behavior-changing condition. Show approval, authorization, and state-transition gates on the affected node or relationship. Even a detailed card alone cannot qualify an otherwise unconditional arrow. Keep source evidence with each asserted claim.

Boundaries express real isolation, ownership, or runtime containment. Group genuinely distinct runtime, storage, or process domains into 2–3 clean non-overlapping rectangles rather than wrapping every client, external actor, or standalone store in its own box. When one view covers both local and remote configurations of a component, omit the machine outline. Put the location on each relevant node, including the configurable one. A machine outline fits a single named deployment or separately drawn deployment alternatives. In either case, the box and the labels must agree about where each component runs.

Cards answer additional reader questions. Keep required topology visible in the diagram. There is no node, edge, source, card, or boundary quota. Let the requested scope determine the number of views. If an authored overview needs regrouping after failure, use [Composition repair](authoring-contract.md#composition-repair). Keep user-supplied or agreed topology fixed.

Relationship labels carry meaning. Give them clear space and preserve action, protocol, direction, async behavior, or cross-boundary meaning. Where the mode schema permits an absent label, omit it only when both endpoints already fully imply it; a collision calls for spacing or routing repair. See [Label repair](authoring-contract.md#label-repair) when measured evidence reports a collision.

Start with automatic routes and endpoint sides. Pin a side only for a necessary branch, return, or supplied geometry. Reserve `via`, `channelX`, `channelY`, and label coordinates for measured defects. Do not trade readability or meaning for fewer crossings.

## Evidence and schema

For a real repository, follow [Repository authoring](repository-authoring.md) while inspecting source. Freeze its credential-free origin and 40-character commit in `meta.repository`, attach inspected repository-relative `sources` to each key semantic node and `citations` to important arrows, and pass `--repo-root` to the first `finalize`. Each reference proves only the fact visible at that location. Follow material relationships and conditions to their actual source; do not reuse a startup citation as protocol or persistence evidence.

Use examples for field shape. Choose fresh IDs, wording and layout unless the user supplied them. Follow the defaults here instead of copying optional showcase fields (`meta.subtitle`, `meta.viewBox`, `meta.column_fit`, `via`, `labelAt`) or example facts.

For Architecture, start with the included schema's top-level rules, `components` and `connections`. If you draw boundaries, check `boundaries[].kind` and `wraps`.

In every mode, check new fields, enums and constrained text against the guide's schema, even when they appear in the example. Resolve `$ref` in the supplied definitions. For missing references or diagnostics, see [Schema lookup](authoring-contract.md#schema-lookup). Keep longer evidence in a card while retaining the fact.

Go straight to the candidate. Skip preliminary help, doctor, starter validation, temporary diagrams and output-path listings.

## Presentation and modes

Omit `meta.animation`. The Viewer starts in Still when the reader has no saved preference. Use the Live/Still button to control playback.

Use one primary authored language from the user's choice or the request/conversation. Set `meta.locale`; `en`, `zh-CN`, `zh-TW`, `es`, `ko`, `ar`, `ru`, `th`, `ja`, and `pt-BR` select a bundled Viewer catalog with nothing further. For other languages, supply `meta.translations` with reusable UI translations, or disclose the fixed Viewer UI and `<html lang>` English fallback. Keep exact product, code, protocol, command, API, and environment names while localizing surrounding explanation. See [Language consistency](authoring-contract.md#language-consistency) for bilingual cases.

Omit `meta.visual_preset` for classic, `meta.subtitle` for a title-only header and `meta.legend` for a truthful automatic [legend](authoring-contract.md#legend-contract). Explicit styles and a subtitle require a user request.

In Architecture and Workflow, choose the closest supported type and check each legend label against every node of that color. If the default misleads, set `meta.legend.entries.<kind>.label` to a shared name such as “Storage” for databases and temporary logs. If labels and lanes already convey the distinction, `meta.legend.mode: "hidden"` omits the redundant key.

Query brands only for an explicitly requested mark on a real product. For an unknown mark with a user-provided URL, follow [Brand marks](brand-marks.md). Never let a badge replace semantic type, label, or relationship facts.

Set required `meta.output` to a portable POSIX-relative `.html` path within the working directory; see [Output path contracts](delivery-contract.md#output-path-contracts) for native path exceptions.

`finalize` performs the browser gate. Keep the complete drawing comfortably readable on desktop, with zero horizontal overflow. Use meaningful vertical rows and intrinsic-height page scroll when necessary. The 6px projected-text check is a failure floor; at 1440px, aim for ordinary context text around 7.5px or larger. See [Automated browser evidence](delivery-contract.md#automated-browser-evidence) when viewport evidence fails.

Use only the defaults for your diagram type. Read [Mode placement](authoring-contract.md#mode-placement) when a mode-specific placement or viewport problem needs more detail.

## ERD

Trace adjacent verified relationships around the central record, often 3–5 related core tables when scope allows. Distinguish declared foreign keys from logical references in the labels. Reserve `fk` for declared constraints.

For a schema-first ERD with more than 8 tables or 50 fields, start the complete-field pass at `standard`. Upgrade to `showcase` only when the full layout stays legible.

- **Columns.** Show every physical column in `entities[].attributes` with its SQL type and source comment. Never substitute cards for table columns.
- **Keys.** List every role in `key` as a single role or a list. A junction column can carry `["pk", "fk"]`. Every `fk` column also needs `references`, such as `"orders.id"`.
- **Domains.** Group tables by function before placement. Give each domain a concise `tag` and every tagged table a `row` and `col`. Fill one solid rectangle of grid cells per domain (a row, a column or a filled block). Try one domain per column. Absolute positions, L shapes and diagonals prevent the renderer from drawing the domain band and trigger `erd/domain-not-drawn`.
- **Sizing.** For a grid ERD with automatic canvas, placement and routing, omit `layout.entityW` and entity `width` to fit fields. With a fixed view box, pinned table or manual route, size wide tables explicitly. A tall ERD with an automatic canvas can scroll vertically to keep fields legible.

## Workflow

For a fresh Workflow v2, use explicit `lane` + `col` (`0..5`, 4–6 cols; omit `layout.mode: "auto"`). Supply `mainPath` for a clear primary route, branch each exception from its triggering step, and label every edge with its action or guard. Keep normal validation/auth checks in active roles (`backend`, or `external` for an IdP), reserving `type: "security"` strictly for rejections and failures in `EX`.

Keep validation, authentication, authorization, rate limiting and policy checks on the normal path in their actual roles. Use `backend` for internal checks and `external` for an outside IdP. Never mark a normal check as `type: "security"`. The bundled `agent-tool-call` example shows field shapes only. In a fresh draft, keep its Approval Gate in the normal agent lane as `backend` and branch to a separate denial in `EX`.

Keep each main lane to 1 horizontal row progressing left-to-right, start independent parallel entry flows at `col: 0`, and align cross-lane handoffs vertically (same `col` or `col + 1`). Omit pixel and routing controls (`via`, `channelX`, `channelY`, `labelAt`, `meta.viewBox`, `width`, `height`) unless fixing a measured diagnostic; do not add empty canvas just to satisfy a viewport ratio. Use `layout.mode: "auto"` (omitting `col`) only as a fallback for compact or legacy graphs. Preserve supplied fixed geometry and v1 sources.

Choose lanes by responsibility or meaningful phase, ordered from entry to execution (keep final outcomes at the right or in their phase, never in a top lane above the entry). Keep local exits with their phase where possible. Avoid one lane per step. Keep rejection, cancellation, rollback and recovery paths distinct.

**Semantic Honesty Rule.** NEVER move a normal step (such as progress reporting or normal completion) into the `EX` exception lane or rename a lane to evade a geometry crossing.

- Mark every edge between consecutive `mainPath` steps with `variant: "emphasis"`. Give every failure edge `role: "error"` and `variant: "security"`.
- Put the `EX` lane last, below all main-path lanes, with `variant: "exception"`, aligning each failure under its triggering step. Reserve rose `type: "security"` exclusively for actual rejections, 4xx/5xx responses and other terminal failures in `EX`.
- Connect each fallback, retry or recovery step to the step it resumes or feeds. Only a clearly labeled terminal outcome may have no outgoing edge.
- Use `backend` for internal parsers and decoders, `database` for a SQLite index and `external` for actors outside the system.
- If a default legend name does not fit the steps, set `meta.legend.entries.<kind>.label` (e.g. “Agent logic” for planners and routers). Use edge labels for actions or conditions without repeating the destination card’s title.

For a column-based [top-to-bottom chain](../renderers/workflow/README.md#vertical-workflows), connect the main steps in order in the same lane and column. Place terminal outcomes in other lanes, one per column in each lane. Omit every `yOffset`, including on outcomes, and leave routes automatic so the compiler can space the steps and arrows.

If edges conflict, check `evidence.verifiedRepair` before adding route controls. Apply the suggested edits together only if the affected positions can change; otherwise adjust only the conflicting step or lane and keep clean grid `col` alignment and entry-first lane order.

In an unpinned draft, omit node `width` and `height`. A node starts at 92px and grows to fit its label, sublabel and tag up to 200px. Explicit canvases and absolute route or label pins retain the previous geometry contract. See the [layout contracts](../renderers/workflow/README.md#layout-contracts) for lane and group geometry.

## Sequence

In long drafts try 28–30 units if labels fit. Widen message gaps for notes and phase boundaries. Preserve supplied times. Use `variant: "return"` for replies, `dashed` for async and `activations` for synchronous work. Shorter drafts can use 28–36px.

Give every message in native JSON a numeric `y` of at least `160`. For fresh drafts try `180, 210, 240`. Avoid uniform 60–70px steps. In compact graphs omit all message times for inference or supply them all. Use explicit times for precise phases and activations. Give participants short role `sublabel`s where names alone are unclear.

Verify replies and synchronous work, including nested waits. If the API handles a call from 180 to 270 and waits for the store from 210 to 240, use `"activations":[{"participant":"api","from":180,"to":270},{"participant":"store","from":210,"to":240}]`. Never infer lifetimes across async handoffs. Coordinate `segments` and activation bounds with the messages they cover. Leave room for phase titles and keep borders at least 4px off arrows.

A note starts below its message. Before the next message sharing that space allow at least 44px for one rendered line, 55px for two or 66px for three. Check wrapping at the final lane width and clear the whole note before closing a phase. For `sequence/note-overlap`, adjust editable times and bounds together, preserving order and meaning.

For a fresh Sequence omit `meta.viewBox` and `meta.column_fit`: automatic height fits the timeline (no 760px floor), 2–3 short-label participants pack below 920px when labels fit, and the canvas still widens for crowded labels up to its readable width; preserve an authored `meta.viewBox`. Set `meta.column_fit: "fixed"` explicitly when historical fixed coordinates are required; use `spread` when a wide viewBox leaves unused horizontal space or meaningful labels need width.

Describe a participant's internal action in a note on its surrounding real cross-participant message, preserving its meaning and order; Sequence self-message loops are not supported.

## Dataflow

Omit optional `row` values on a first draft. Always mark the primary data path with `variant: "emphasis"`. Give each verified contributor to a join its own labeled input. Check bypass flows for crossings between stages.

Assign each node to one of 2 to 5 stages. Pin a row (0–4) only for a required order. Draw verified fallbacks, such as a failed write redirecting data to another destination.

- Name nodes for the service, operation, store or view that handles the data. Put payload names on flows. Place each node in the stage where it runs, stores data or renders output.
- Keep CJK–ASCII spacing consistent (`MCP 服务`, `Codex 输出`).
- Keep the caller, auth checks and rejections out of Storage. Show verified flows from the caller’s identity to each guarded write and from stored data to its readers.

Follow the [Dataflow canvas and showcase defaults](authoring-contract.md#dataflow). Adjacent stage centres sit 215px apart and default nodes are 112px wide, leaving about 100px between them, so keep a flow label within about 17 text units, counting CJK as two, and move further detail into a card. Add dimensions or route controls for supplied geometry or a measured constraint.

Keep single-line node sublabels short, especially in the first stage, where automatic Showcase sizing allows at most 152px including padding. Prefer automatic rows or distinct `(stage, row)` slots. When repairing a label, first release optional coordinates and check that readers can still associate it with its own arrow.

For Dataflow lineage, work backward from every requested output to the values its producer actually consumes. A transformation that combines a raw payload with derived configuration receives a separate labelled input for each; each upstream node may forward only values it actually outputs. Use `database` for an evidenced storage endpoint, naming the file or store. Represent a computed in-memory result through its producing `backend` operation and name the resulting fields in its label or sublabel.

- Use one `database` node per distinct store for both reads and writes. Give every flow a non-empty `label`. Use `default` (or omit `variant`) for ordinary dependencies, returns, fallbacks and conditional or empty branches. Use `emphasis` for primary data and `security` for verified policy checks such as authorization, quotas or PII handling. Reserve `variant: "dashed"` for async, event or batch flows. For a user-requested convention, make `meta.legend.entries.<variant>.label` describe every flow using that variant, following the [legend contract](authoring-contract.md#legend-contract).

## Lifecycle

Choose one stateful entity with verified transition guards and meaningful terminal outcomes. Check whether recovery resumes the same attempt or starts a new attempt. Never invent retries.

Use Lifecycle schema v3. List the happy path in `mainPath` and author every transition, including the main path. Keep behavior-changing guards in short transition labels.

The renderer places all other states and routes. Preserve each exit's label, note and variant. [Eligible equivalent exits](../renderers/lifecycle/README.md#layout) share routing automatically. Notes can widen the same label box and are hidden in the default Read view.

Before drawing a retry loop, check which identifier survives. If the same attempt resumes, a recoverable failure needs a real transition back to an active state. A “retry” card alone leaves the failure terminal.

If retry creates a new attempt ID, leave the old attempt’s `failed` state with no outgoing transitions. Drawing `failed` → `queued` would reopen the old attempt. Branch before `failed` to a terminal handoff such as “Retry scheduled”, or use a Workflow with separate attempt lanes to show both attempts in full.

## Class

For a first draft, omit `row`, `col` and `pos` on every type. Include verified method parameters and return types. Check measured member wrapping before adding rows.

Show a representative contract surface, typically 4–6 core types and the members that explain their collaboration. Keep all requested types and members. Split an unreadably dense sheet into focused views when scope allows.

Omit `meta.viewBox` and leave routes, sides and labels unpinned. Long members widen a type from 180px toward `layout.typeMaxW` (normally 300px) before wrapping. Check desktop text size if you raise that limit. Use `layout.gapX` for horizontal spacing. Preserve supplied geometry. To replay [reported cells](authoring-contract.md#class), copy the full `layout` including `typeMaxW` and `gapY`. Set `ARCHIFY_CLASS_REPLAY` to the reported `replay` value on each run for label and marker spacing.

## Tree

Choose `layout.direction` by branch breadth and measured height. If a broad outline runs several screens tall with `"right"`, compare the default `"down"` layout and check label readability.

Choose representative branches across the relevant directories. Give ambiguous files and modules short, sourced role `sublabel`s. Keep an exhaustive single-directory listing when requested.

## Timeline

Reserve a single-event track for a meaningful distinction. With few distinct timestamps, check the compressed axis and compare a narrower `layout.width`. Preserve timestamp precision and offsets.

Use an explicit offset or `Z` in every event's ISO 8601 `at`, or write every `at` as a calendar date (`YYYY-MM-DD`, without `meta.timezone`) for milestones that have no time of day. Keep time zone notes consistent with the display zone in `meta.timezone` (UTC by default). Write visible event text in `title`. When using lanes, assign every event to one. Mark recorded times `meta.evidence: "observed"` and explanatory timelines `"illustrative"`. For repository history, trace dates to the pinned history and cite the file that records the event. See [Timeline](authoring-contract.md#timeline).

## Waterfall

Prefer an end-to-end timing window with evidence of nested work or a bottleneck. Explain significant gaps in child coverage. Preserve measured spans and never infer idle time or hidden work from a gap.

Supply each span's `start` and `end` or `duration` in the same `meta.unit`. Resolve parent IDs and preserve overlaps. Use `meta.evidence: "measured"` only with recorded timing. Label illustrative durations explicitly. Source structure alone cannot establish elapsed time. See [Waterfall](authoring-contract.md#waterfall).

## Layout and routing

### Manual Architecture placement and measured repairs

Read this section only when placing components manually or repairing a measured layout defect. Keep supplied fixed geometry authoritative. Use the actual relationships to choose positions.

- **Main path**: the reader's main journey, neighbors adjacent in reading order. Let a medium path step through meaningful rows instead of making a shallow horizontal strip.
- **Branch or store**: directly above or below the node that owns, reads, or writes it, centered on that node so the edge is one straight segment. Keep all stores and branches of one row on the same side of it.
- **Return** (back to an earlier main-path node): put its source on the side of the main path with no branches or stores, so it runs through an empty corridor instead of crossing them.
- **Second entrance** into a node that already has an incoming edge: place the new source so it reaches that node from another side, usually directly below or above it.
- **Fan-out**: a side with k relationships needs at least `32 + 14 × (k − 1)`px (four need 74px). Spread a hub's counterparts over two or three sides, or enlarge the hub. Center a parent on its children and align a child with its only parent.

For a manual placement, trace each non-main relationship: its straight or one-bend corridor must not pass another node or cross another relationship. If it does, move the endpoint that is off the main path. Start the main actor and its first connected step together near the canvas origin (about `[40, 40]`, not `[200, 200]`); use content rows for vertical rhythm. Empty top/left margin from a high origin wastes canvas and drops fill without improving readability.

Before writing positions, budget every labeled edge between side-by-side boxes, on the main path or not, at `6.5px × ASCII units + 21px` of clear gap, counting CJK as two units; use its own label length, not a row-wide fixed gap.

A boundary frame is the padded box around all of its members: place members as one compact axis-aligned cluster (no empty bay that lets a non-member sit inside the padded frame) and keep every non-member, especially an external actor, outside that box.

Keep an Architecture canvas within 1240px wide, or 1790px when it is at least 1.55 times as wide as tall; past that its 8px relationship labels drop below the desktop floor. Size Architecture sublabels for their preferred 9px text at `5.4px × text units + 8px`, with CJK counting twice; keep supporting copy concise without dropping required facts.

The [Geometry reference](authoring-contract.md#executable-geometry-rules) has measured spacing, port, canvas, and route rules for a diagnosed layout problem.
