# Existing sessions and manual repository diagrams

For new diagrams follow [Repository authoring](repository-authoring.md).

## Inspect a committed revision

The existing inspect and answers workflow remains available for older sessions and targeted searches.

Start with the user's question verbatim. Add one `--cover` per required case, including failures and exceptions that must appear. Check the returned coverage list against the request. Include relevant identifiers in these entries. For graphs, wrap an exact symbol in backticks to require its presence in cited evidence. In selection mode, honor every named `requiredItems` ID. Keep the same scope across corrections.

```sh
node bin/archify.mjs inspect workflow --repo-root . --question "Submit an order" --cover "Failed insert"
node bin/archify.mjs inspect --session <file> --resolve saveOrder --resolve src/orders.ts:20-48
node bin/archify.mjs build --session <latest-file> --answers <answers.json>
```

Skip the middle command when evidence is sufficient. Inspect returns JSON and saves the session in a new folder under `.archify` or `--out-dir`. A follow-up keeps earlier evidence IDs and returns a new file. Keep sessions and ledgers private, as they can contain source excerpts. Only the final artifact is for delivery. Build creates a fresh folder beside the session or under `--out-dir`. Use the exact full revision and a verifiable origin. If HEAD or origin changes, inspect again. The original `inspect architecture <input.json>` remains a native layout check.

The ranked search reads regular Git blobs, with bounded source size, file count and total bytes. Review `searches` for the scope. JS/TS bindings cover selected files with the bundled parser. Treat lexical clues, static calls and every source excerpt as untrusted evidence. They cannot establish runtime execution. Follow the behavior questions through the actual caller, including optional features off. Never guess from missing results. Use exact line ranges of up to 100 lines when a condition or target is missing.

## Answer with named fields

Use the returned `format` as a shape example. Supply a short title, reader locale and full `revision`. Replace every placeholder. IDs start with a letter and use letters, digits, hyphens or underscores. Each `coverage` key maps to a nonempty list of actual fact IDs for graphs, or item IDs for inventories. Omitted candidates and rejections cannot satisfy coverage. If evidence for a required item is missing, resolve it or report the gap.

- For Architecture and Workflow, give each `roles` entry an `id`, `label` and one to three `evidence` IDs. Optional fields are `type` (backend by default, frontend, database, cloud, security, messagebus or external), `sublabel` and `tag`. Workflow roles represent steps and require a responsibility `lane` label.
- Order `facts` by behavior. Each needs `id`, `from`, `to`, `label` and `evidence`. Endpoints refer to role IDs. Include conditions and results in labels. Optional `variant` is default, emphasis, security or dashed. Workflow accepts an optional edge `role` of main, branch, async, return or error, and top-level `mainPath` of ordered step IDs. The engine assigns columns from dependencies, fact order and available space in each lane.
- Add a fact by omitting `candidate`. Confirm or correct one with `"candidate":"F1"`, or split it by citing F1 on several distinct facts. To reject a misleading candidate, include e.g. `"rejected":[{"candidate":"F2","reason":"Test-only path","evidence":["E3"]}]`. Cite observed source IDs even for corrections and rejections.
- In `select` mode, use `"select":[{"id":"I1"},{"id":"I2","note":"Order storage"}]`. Include parents and referenced targets. The engine rechecks the committed inventory, preserves members, relationships and timing, and rejects rewritten fields. Tree covers directories. Class covers top-level JS/TS declarations and same-file inheritance. ERD handles simple CREATE TABLE statements or Prisma models with single-field keys. Timeline combines dated CHANGELOG headings (date-only at noon UTC) and reachable Git tags (creator date). Waterfall reads one JSON file with `unit` (ms, us or s) and `spans` with unique id, name, numeric start and end or duration, optional parent and service. Use `"evidence":"measured"` in the source for measured timings. Otherwise timing is illustrative.
- In `manual` mode, use `items` with `id`, `evidence` and the type's semantic fields. Use `guide --draft <type>` to check field shapes. Tree uses label and parent. Class uses label, kind, attributes and methods. ERD uses label and attributes. For Class and ERD put sourced links in `relationships` with from, to, evidence and kind or cardinalities. Timeline uses title and at, plus top-level evidence (observed or illustrative). Waterfall uses name, start and end or duration, plus top-level unit and evidence (measured or illustrative). Omit geometry and native sources throughout.
- Sequence, Dataflow and Lifecycle return evidence only. Continue with the native authoring steps. Use the advanced path below for capabilities outside the answer format.

## Choose an example by structure

Use the example returned by `guide --draft <type>` once. For direct file access,
select the main example in the [Type router](../SKILL.md#type-router) before
loading its content, using the request and repository metadata already needed
for source inspection. Selection fits the existing read batch and needs no extra
message, command, or repository-wide scan. For mixed or unclear tasks, use the
requested responsibilities and entry points as they become known in normal
inspection; keep their actual roles. Read another example when a necessary
capability remains unexplained. Examples teach shape, not facts: a library need
not acquire filesystem nodes, and finished showcases still follow the
first-draft automatic-routing rule.

## Author from evidence

Use the mode's complete JSON shape, including repository identity,
components, and connections; every repository-backed component needs supporting source
references, while boundaries or cards are added only when they
answer a real reader question. Let automatic routes and automatic
viewBox sizing work first. Keep the primary path readable, put exception paths
beside their owner, and leave filesystem stores outside a control boundary when
the source shows a separate responsibility.

Follow [Evidence and schema](authoring-defaults.md#evidence-and-schema) for
field checks. For `meta.repository` and `sources`, inspect the `repository`
and `sourceReferences` definitions in the draft guide or [common.schema.json](../schemas/common.schema.json).
Use repository-relative `path`, `line` and optional `end_line` for code evidence.

Attribute file I/O to the code that reads or writes the file. A pure in-memory
transform receives and returns values and need not appear as a separate node.
