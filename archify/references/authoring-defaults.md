# Authoring defaults

For a fresh candidate, read the shared rules from [Composition and meaning](#composition-and-meaning) through [Presentation and modes](#presentation-and-modes), plus your diagram type's section if listed. A frozen candidate going straight to `finalize` needs these rules only if a repair changes its authorship.

## First draft checks

Write complete JSON with fresh IDs and labels in the reader’s language. Set `meta.locale` explicitly. For Chinese choose `zh-CN` or `zh-TW`. Bare `zh` has no translation. Use a portable relative `.html` path in `meta.output` and the requested `meta.quality_profile` (default `showcase`). Preserve supplied geometry. Otherwise omit optional positions, sizes, ports, routes, label offsets and canvas dimensions, even when present in an example. Supply required Workflow `col` and Sequence `y` for ordering only. Omit animation, visual presets and legend overrides unless requested or needed for meaning.

Trace defaults with optional features off. Branch actions from the input each reads. Show required links, request and response directions, and guards on the canvas. Test one exception, including in cards. Does one or every input trigger it? Is the limit per call? Check “only” and “always” against bypass flags and alternate callers. For streams, distinguish what is sent immediately, buffered and finally stored. Follow errors through handlers to the caller's result. Omit unverified extras.

For repository diagrams include `meta.repository` with a credential-free origin URL and 40-character revision. Put one to three inspected `sources` on each primary element. Cite the owner of each action with repository-relative `path` and `line`. Copy numbers from the pinned file, e.g. `git show <revision>:<path> | nl -ba`. Add `end_line` only for a range whose last line you saw. The end requested from a tool can exceed the file. Use `citations` on relationships with the same reference format. Keep sources off cards. Pass `--repo-root` to `finalize`.

`guide --draft <type>` includes the type schema and selected common definitions. Read any additional referenced definition you use in `schemas/common.schema.json`. Resolve reference links from `references/authoring-defaults.md`. Run `finalize` directly after writing the complete candidate. For automatic layout, stop on pass and deliver. Correct only reported input errors. On `engine/layout-defect`, report the failure and receipt with the unchanged candidate. Never add geometry, adjust ordering for appearance or delete facts to pass.

## Architecture

Start a fresh Architecture with top-level `"layout": {"mode": "auto"}`. Use the matching showcase example for component and relationship fields. Write the components, relationships and real boundary memberships.

- Draw for a newcomer who should grasp the system in half a minute. Show the parts and handoffs they need, usually 8–14 components, and merge parts that always act together. Put the primary caller or entry first in `components`. Draw one arrow per interaction the reader must follow, not one per call site, and omit obvious implicit returns (such as a generic “return result”) unless they carry a distinct protocol, condition, or failure path.
- Label each component by its role in plain domain words, keeping `label` and `sublabel` short enough for a single line each; optionally use `tag` for a short layer, owner, or runtime. Match each component's `type` (`frontend`, `backend`, `database`, `cloud`, `security`, `messagebus`, `external`) to its real role instead of labelling everything `backend`. Keep file paths, line numbers and function signatures out of labels and sublabels: `sources` and `citations` carry the location, and the Viewer shows it on demand. Put long lists of providers, flags and implementation details in cards unless the reader needs them to follow a connection.
- Group real process, runtime, or trust boundaries with 1–2 `boundaries` (for example, wrapping the core process between external callers and stores) so white cards read in clear layers. Mark one coherent primary flow from entry through core execution with `variant: "emphasis"`.
- Keep connection labels ultra-short (1–3 words or 2–6 Han characters, e.g. `HTTPS`, `SQL`, `读取会话`) so they stay on a single slim pill; move longer guards, exceptions, and qualifiers into the connection's `detail`. Avoid absolute words (“only”, “always”, “sole”, “all”, `只/唯一/所有/全部/均`) unless the cited code rules out exceptions.
- Omit `pos`, `row`, `col` and `size` on unplaced components so the renderer fits ordinary text and arranges the components. Omit `meta.viewBox` for intrinsic height and boundary `pad` for automatic spacing unless the user supplied them; preserve any user-supplied `meta.viewBox` or `pad` as written.
- Preserve supplied positions in `pos` and use `mode: "grid"` for supplied row/column assignments. For existing manual placement, see [Layout and routing](#layout-and-routing).
- Leave adjacent request/reply directions automatic when no required side constraint prevents parallel straight lines. Preserve supplied side pins.

### Deployment ownership

Omit `meta.engineering_profile` for an ordinary system overview. Enable the [engineering profile](authoring-contract.md#engineering-profile-default) only for an explicitly requested production deployment topology, ownership handoff or fail-closed deployment review with known facts.

- With `meta.engineering_profile: "deployment-ownership"`, give every non-external component an owner in `tag` and list its ID in the `wraps` of exactly one `region`.
- Define at least one private `security-group`, keep each group within one region, include every `database` in a group's `wraps`, and name the mechanism in `label` on every crossing of either boundary.

### README diagrams

For a README Architecture diagram, keep the action or payload on its arrow and put supporting detail in an adjacent caption. Inspect the export at the document’s normal column width. Report any difficulty following the primary handoff. Preserve automatic layout.

## Composition and meaning

Use the [per-role text budgets](delivery-contract.md#automatic-text-budgets). Keep the action or guard recognizable on the canvas. Every node and explicit relationship accepts a plain-text `detail` string for the full claim. For example, use `"label": "Retry eligible", "detail": "Retry only when the lease has expired and fewer than three attempts have failed."` Keep each qualifier and verify both fields together.

For Architecture, default to a system overview led by the main user journey unless the user asks for a narrower mechanism, module map, or deployment topology. Group cooperating roles in accurately named subsystems when that still explains the requested interaction. Separate roles when grouping would hide control ownership, a trust or persistence boundary, lifecycle behavior, or another distinction the reader asked about. Keep secondary and opt-in capabilities in concise sourced notes unless their path matters to the requested question. Name a deliberately narrower scope in the title.

Preserve every requested responsibility, relationship direction, protocol, and behavior-changing condition. Put approval, permission and transition guards in the affected label or sublabel. Architecture, Workflow, Dataflow and Lifecycle hide node `tag` in the default Read view. Even a detailed card alone cannot qualify an otherwise unconditional arrow. Keep source evidence with each asserted claim.

Boundaries express real isolation, ownership, runtime, or persistence facts. When one view covers both local and remote configurations of a component, omit the machine outline. Put the location on each relevant node, including the configurable one. A machine outline fits a single named deployment or separately drawn deployment alternatives. In either case, the box and the labels must agree about where each component runs.

Cards answer additional reader questions. Keep required topology visible in the diagram. There is no node, edge, source, card, or boundary quota. Let the requested scope determine the number of views. If an authored overview needs regrouping after failure, use [Composition repair](authoring-contract.md#composition-repair). Keep user-supplied or agreed topology fixed.

Relationship labels carry meaning. Give them clear space and preserve action, protocol, direction, async behavior, or cross-boundary meaning. Where the mode schema permits an absent label, omit it only when both endpoints already fully imply it; preserve it on collision. For explicit geometry see [Label repair](authoring-contract.md#label-repair) when measured evidence reports a collision.

Start with automatic routes and endpoint sides. Leave them automatic throughout delivery.

For diagrams with explicit geometry, follow the supplied constraints. Pin a side only for a necessary branch, return, or supplied geometry. Reserve `via`, `channelX`, `channelY`, and label coordinates for measured defects in editable manual layouts. Do not trade readability or meaning for fewer crossings.

## Evidence and schema

For a real repository, follow [Repository authoring](repository-authoring.md) while inspecting source. Freeze its credential-free origin and 40-character commit in `meta.repository`, attach inspected repository-relative `sources` to each key semantic node, and pass `--repo-root` to the first `finalize`. Each reference proves only the fact visible at that location. Follow material relationships and conditions to their actual source; do not reuse a startup citation as protocol or persistence evidence.

Use examples for field shape. Choose fresh IDs, wording and layout unless the user supplied them. Follow the defaults here instead of copying optional showcase fields (`meta.subtitle`, `meta.viewBox`, `meta.column_fit`, `via`, `labelAt`) or example facts.

Place optional `cards` beside `meta` at the document root. Each card has a `dot` color, a `title` and an `items` array of strings.

For Architecture, start with the top-level rules, `components` and `connections` in [architecture.schema.json](../schemas/architecture.schema.json). If you draw boundaries, check `boundaries[].kind` and `wraps`. Follow relevant `$ref` links into [common.schema.json](../schemas/common.schema.json). You can skip unrelated sections of both schemas.

In every mode, check each new field, enum and constrained text against its [schema definition](authoring-contract.md#schema-lookup), even when it appears in the example. Keep longer evidence in a card while retaining the fact.

Go straight to the candidate. Skip preliminary help, doctor, starter validation, temporary diagrams and output-path listings.

## Presentation and modes

Omit `meta.animation`. The Viewer starts in Still when the reader has no saved preference. Use the Live/Still button to control playback.

Use one primary authored language from the user's choice or the request/conversation. Set `meta.locale`; `en`, `zh-CN`, `zh-TW`, `es`, `ko`, `ar`, `ru`, `th`, `ja`, and `pt-BR` select a bundled Viewer catalog with nothing further. For other languages, supply `meta.translations` with reusable UI translations, or disclose the fixed Viewer UI and `<html lang>` English fallback. Keep exact product, code, protocol, command, API, and environment names while localizing surrounding explanation. See [Language consistency](authoring-contract.md#language-consistency) for bilingual cases.

Omit `meta.visual_preset` for classic, `meta.subtitle` for a title-only header and `meta.legend` for a truthful automatic [legend](authoring-contract.md#legend-contract). Explicit styles and a subtitle require a user request.

In Architecture and Workflow, check each legend label against every node of that color. When a default such as “Database” or “Agent logic” misleads, choose the closest supported type and set `meta.legend.entries.<kind>.label` to an accurate shared name, such as “Storage” for databases and temporary logs. If labels and lanes already convey the distinction, `meta.legend.mode: "hidden"` omits the redundant key.

Query brands only for an explicitly requested mark on a real product. For an unknown mark with a user-provided URL, follow [Brand marks](brand-marks.md). Never let a badge replace semantic type, label, or relationship facts.

Set required `meta.output` to a portable POSIX-relative `.html` path within the working directory; see [Output path contracts](delivery-contract.md#output-path-contracts) for native path exceptions.

`finalize` performs the browser gate. Keep the complete drawing comfortably readable on desktop, with zero horizontal overflow. Use meaningful vertical rows and intrinsic-height page scroll when necessary. The 6px projected-text check is a failure floor; at 1440px, aim for ordinary context text around 7.5px or larger. See [Automated browser evidence](delivery-contract.md#automated-browser-evidence) when viewport evidence fails.

Use only the defaults for your diagram type. [Architecture](#architecture) is above. For other modes, jump to [ERD](#erd), [Workflow](#workflow), [Sequence](#sequence), [Dataflow](#dataflow), [Lifecycle](#lifecycle), [Class](#class) or [Tree](#tree). Read [Mode placement](authoring-contract.md#mode-placement) when a mode-specific placement or viewport problem needs more detail.

## ERD

For a schema-first ERD with more than 8 tables or 50 fields, start the complete-field pass at `standard`. Upgrade to `showcase` only when the full layout stays legible.

- **Columns.** Show every physical column in `entities[].attributes`. Keep its SQL type in `type`. Append an existing column comment there as `SQL_TYPE｜comment`. Never substitute cards for table columns.
- **Keys.** List every role in `key` as a single role or a list. A junction column can carry `["pk", "fk"]`. Every `fk` column also needs `references`, such as `"orders.id"`. For a composite unique key, identify the column group together in a card so the badges cannot imply separate uniqueness.
- **Relationships.** In a physical schema, reserve `fk` and `references` for declared constraints. Show application joins as relationships labelled with the operation or field. An `_id` suffix alone proves neither. For a child-to-parent key, the child end counts children per parent. Use `fromOptional: true` if a parent can have none. A nullable key can make the parent end optional. Preserve uniqueness.
- **Domains.** Give tables in one functional group the same concise `tag`. For a fresh draft omit `row`, `col` and `pos` on every table. Leave the canvas, ports, routes and labels unpinned so the renderer can pack the groups. If supplying a grid, assign every cell and fill one solid rectangle per tag. Gaps or absolute positions can trigger `erd/domain-not-drawn`.
- **Sizing.** For a grid ERD with automatic canvas, placement and routing, omit `layout.entityW` and entity `width` to fit fields. With a fixed view box, pinned table or manual route, size wide tables explicitly. A tall ERD with an automatic canvas can scroll vertically to keep fields legible.

## Workflow

Use schema v2 with `layout.mode` set to `auto`. Omit `meta.viewBox`, positions, widths and route controls. The engine measures cards from 92px to 200px, wraps text and ignores legacy edge pins. Preserve supplied fixed geometry and v1 sources in native mode.

Name the exact trigger and branch condition. A card and its button may run different actions. Trace who completes each request, when rollback applies, what survives and who retries. Resume the same job at its start step, never at creation. Keep nonblocking warnings on the continuing path. Distinguish rejection, cancellation, rollback and recovery.

For `semanticChecks`, derive `allowedRoots` and `allowedTerminals` from every edge, including branches. Check missing transitions before declaring entries without incoming edges and exits without outgoing edges.

Group lanes by responsibility or phase. Avoid one lane per step. Use separate lanes for real handoffs. Put alternate entries before their destination and failures near their cause or in recovery. List forward node IDs in `mainPath`. Write each connecting edge, including returns and retries in `edges`. Give branches a `role` and a `condition`. Ordered automatic `phases` list disjoint `nodeIds`.

In native mode advance left to right through columns 0–5, reusing a column at handoffs. Reserve distinct outcomes and clear approaches from every cause. Native phase ranges are inclusive and disjoint. After `fromCol: 0, toCol: 1` start at 2 or later.

For a native [top-to-bottom chain](../renderers/workflow/README.md#vertical-workflows), connect steps in order in the same lane and column. Put terminal outcomes in other lanes, one per column per lane. Omit all `yOffset`, including on outcomes, and leave routes automatic. Forks, loops and nonterminal outcomes need distinct positions.

For existing manual conflicts check `evidence.verifiedRepair` before adding route controls. Apply edits together only if affected positions can change. Explicit canvases and absolute pins retain native [layout contracts](../renderers/workflow/README.md#layout-contracts).

## Sequence

Give every message a numeric `y` of at least `160`. For an interior segment title, plan the first message at `firstY >= max(160, segment.from + 44)`. The 44px budget includes a 4px inset, an 18px title, a 2px gap and 20px for the message label above the arrow.

Keep each participant sublabel to a short role, module or protocol. Move URLs and other details to cards or messages.

For a fresh Sequence omit `meta.viewBox` and `meta.column_fit`: automatic height fits the timeline (no 760px floor), 2–3 short-label participants pack below 920px when labels fit, and the canvas still widens for crowded labels up to its readable width; preserve an authored `meta.viewBox`. Keep explicit `meta.column_fit: "fixed"` for historical fixed coordinates. Only for an authorized change to existing fixed columns, use `spread` when a wide viewBox leaves unused horizontal space or meaningful labels need width.

Describe a participant's internal action in a note on its surrounding real cross-participant message, preserving its meaning and order; Sequence self-message loops are not supported.

For fresh placement, budget vertical space for that note before placing the next message: 28px is the basic spacing for messages without notes, not a note budget. A note extends below its message; allow at least 44px for one rendered line, 55px for two, or 66px for three before the next message sharing that space (for example, a three-line note at y=200 needs the next message at y=266 or later). Wrapping depends on the final lane width, so leave more room for longer notes and preserve every note's meaning rather than deleting it. These gaps do not guarantee clearance from segment titles, other notes or activations. Preserve supplied times. Do not adjust message positions after a pass.

## Dataflow

Write 2–5 `stages` with **at most five nodes per stage**, even with automatic rows. Count the nodes in each stage before writing flows. Split a crowded stage by responsibility and check that the stage names still describe their contents. Give each node a zero-based `stage`. **Omit `row`, `fromSide` and `toSide` by default.** The renderer can then reorder nodes and spread arrows. Retain a supplied row (0–4). Preserve supplied geometry.

Trace each requested output back through its producer's reads, joins and permission checks. For each arrow, find where the sender gets the fields the receiver needs. A byte prefilter may run before decoding. A filter using a decoded key belongs after decoding. If preview and export each load the selected record, branch from the record. Connect preview to export only if export consumes the preview. Hide optional branches and trace the default outputs again. A report combining saved summaries with live samples needs both inputs. Show separate inputs for raw data and derived configuration. Label optional inputs with their conditions. Distinguish a read request from the returned data.

With the [default canvas](authoring-contract.md#dataflow), a flow label has about 100px between adjacent nodes. Aim for 17 text units, counting CJK as two. Keep the payload or condition on the arrow and move supporting detail into a card.

Keep single-line node sublabels short, especially in the first stage, where automatic Showcase sizing allows at most 152px including padding. Prefer automatic rows or distinct `(stage, row)` slots.

Leave `labelAt`, `labelDx`, `labelDy` and `labelSegment` unset for automatic placement. Even a zero offset pins the label. In an editable manual layout only, when repairing a label, first release optional coordinates and check that readers can still associate it with its own arrow.

Use `database` for an evidenced file or store. Show who writes it, unless it enters the system as an external input. Represent computed in-memory values through the producing `backend` operation. Name the fields it actually returns.

Dataflow requires a non-empty `label` on every flow. Omit `meta.legend` for standard meanings. An omitted `variant` or `default` means ordinary data flow, including returns and fallbacks. Use `emphasis` for primary data, `security` for policy/PII and `dashed` only for async batch. For a different convention, `meta.legend.entries` accepts these four keys plus `database`. Other node types such as `external` are invalid there. Each override must describe every matching item. See the [legend contract](authoring-contract.md#legend-contract).

## Lifecycle

For Lifecycle use schema v3: list the happy path in `mainPath` and author every transition, including the main path; the renderer places all other states and routes. Preserve each exit's label, note and variant; [eligible equivalent exits](../renderers/lifecycle/README.md#layout) share routing automatically. Keep transition labels short. Keep behavior-changing guards in the transition label. Notes can widen the same label box and are hidden in the default Read view.

Follow one object's identifier along `mainPath`. For each transition, check which object's status changes. Can a job finish while a reply is pending? If so, show the wait on the message or in a note and keep the job's direct path to completion. Keep concurrent lifecycles separate. Label cross-object effects, including when a count changes but the worker stays stopped.

Before drawing a retry loop, check which identifier survives. If the same attempt resumes, a recoverable failure needs a real transition back to an active state. A “retry” card alone leaves the failure terminal.

If retry creates a new attempt ID, leave the old attempt’s `failed` state with no outgoing transitions. Drawing `failed` → `queued` would reopen the old attempt. Branch before `failed` to a terminal handoff such as “Retry scheduled”, or use a Workflow with separate attempt lanes to show both attempts in full.

## Class

For a fresh Class diagram, omit `row`, `col` and `pos` on every type. Leave `meta.viewBox`, ports, routes and label positions unset. The renderer measures the members and places related types together. Preserve any supplied geometry.

If you group free functions in a box, name the module in its visible label. Trace who produces and who reads each key result. Returning a result and consuming it are distinct dependencies. Keep both when shortening crowded labels.

Check both endpoint kinds. Use `realization` only from a non-interface implementation to an interface. A factory can return an object typed by an interface. Draw the object as the implementation when the source supports it. Matching method signatures alone do not establish inheritance. Use `inheritance` from a class to its base class or an interface to its base interface. For `composition` or `aggregation`, the whole is `from`. Keep essential facts in names, members or short relationship labels. A type's `sublabel` appears in its detail panel.

## Tree

For a repository or directory Tree set `layout.direction: "right"`; keep the default `"down"` for a shallow, balanced breakdown.

## Timeline

Use an explicit offset or `Z` in every event's ISO 8601 `at`. Write visible event text in `title`. When using lanes, assign every event to one. Mark recorded times `meta.evidence: "observed"` and explanatory timelines `"illustrative"`. For repository history, trace dates to the pinned history and cite the file that records the event. See [Timeline](authoring-contract.md#timeline).

## Waterfall

Supply each span's `start` and `end` or `duration` in the same `meta.unit`. Resolve parent IDs and preserve overlaps. Use `meta.evidence: "measured"` only with recorded timing. Label illustrative durations explicitly. Source structure alone cannot establish elapsed time. See [Waterfall](authoring-contract.md#waterfall).

## Layout and routing

### Manual Architecture placement and measured repairs

Read this section only for explicit geometry. Never switch an automatic draft to manual placement for repair. Keep supplied fixed geometry authoritative. Use the actual relationships to choose positions.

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
