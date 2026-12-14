# Repository-backed authoring

Use this reference when a diagram of any type must explain a real repository. The source is
the authority for responsibilities, calls, boundaries, and persistence. The
diagram is complete when the requested meaning is covered and every asserted
fact has supporting source evidence.

## Explore on demand

1. **Freeze identity.** From the target repository, record `git rev-parse
   HEAD`, `git remote get-url origin`, and `git status --short`. Remove HTTP(S)
   userinfo (including usernames, passwords, and tokens) before recording the
   origin or placing it in the candidate. Preserve its transport, port, path and
   `.git` suffix; do not rewrite an internal SSH origin as HTTPS. Pin the credential-free URL and
   forty-character revision in `meta.repository`. Use `link_mode: "local-only"`
   for an SSH origin, unsupported forge, intentionally local-only source links,
   or a local fixture whose HTTPS URL is only a repository identity; retain the
   URL and revision. Web links require a supported GitHub, Gitee, or GitLab HTTPS
   origin; GitHub, Gitee, gitlab.com, and a self-managed GitLab host declared with
   `provider: "gitlab"` match their SSH origin on the same host. If the
   worktree is dirty, note the changed paths in your reply; the candidate has no field for them. Repository evidence is verified
   against committed bytes at the pinned revision, not working-tree edits:
   inspect a clean checkout at that revision for any cited changed path. Do not
   present uncommitted bytes as evidence for `HEAD`; `local-only` does not record
   a verifiable snapshot of those bytes.

2. **Map the slice.** Locate the relevant entry points in project instructions,
   manifests, registrations and deployment configuration. Follow the caller
   through each requested branch to its input, output or side effect. Check
   which interface real clients use. A registered API may have no UI caller.

   For each process or machine boundary in scope, check where the caller
   runs, who receives the payload and where processing occurs. A local CLI
   or SDK can send content to a hosted provider. Follow the adapter to the
   selected endpoint and check what leaves the machine before claiming local
   processing. Show the default and optional paths with their enabling
   conditions, including handoffs through different runtimes.

3. **Trace ownership.** Derive runtime and I/O relationships from the observed
   actor, operation, and target at their call sites; deployment and trust
   relationships use the corresponding configuration or enforcement evidence. Distinguish the controller requesting
   an operation from the runtime that executes it and the store receiving bytes.
   When the reader asks who decides the outcome, follow a check result back to its
   caller. Show who runs the check, who uses it to select or accept the result,
   and when the result is recorded. Preserve any condition that reuses a prior
   check if drawing an unconditional step would change the answer.
   For each requested data item, trace its producer, stored representation,
   readers and invalidation. A service can issue a secret once, persist a
   hash and revoke sessions in a different table. Attach each write to
   the store it actually changes. Check for writes behind read-heavy screens.
   Use [Composition and meaning](authoring-defaults.md#composition-and-meaning)
   to decide which roles need separate nodes.
   For a message, check what survives if the recipient goes offline. Show
   any durable queue and the condition for delivery. An in-process inbox
   may have no backing store.

4. **Record evidence while reading.** Keep exact repository-relative paths and
   inclusive line ranges for each component and meaningful relationship. Follow
   actual branches, retries, fallbacks, and error handling. Check loaded flag
   defaults, what the client sends and what the handler accepts. For a state
   change, verify the actual write or execution site and the conditions that
   permit it. Check what happens on failure and whether success means the
   request was accepted or processing finished.

   Trace requests and replies separately. For each update, follow the
   recipient's read or subscription back through any relay to the writer.
   Check publication filters before grouping updates on one arrow. A saved
   progress event may appear in a history query but never reach live subscribers.

   For task-specific status or progress, trace the same request, job, or
   dispatch identifier from creation through storage to the recipient's query
   or subscription. Verify any identifier mappings. Keep identically named
   statuses separate when they describe different objects or scopes.

   Trace each command to its handler. For cancellation, failure or retry,
   check all writers of the status, including timeouts and restart recovery.
   Compare initial delivery with replay. The same failure can cancel one
   attempt and requeue the other. A refused request can leave state unchanged.

   For a shortcut or fallback, read the entire condition at the call site.
   Preserve each clause whose absence would change which path runs. Check the
   arrow, its label, and any explanatory card against a case where just one
   of those clauses changes.

   Verify every factual claim in cards and edge notes against the code that
   consumes the value or enforces the rule. Check whether a different provider,
   format, mode or completion time changes the claim. Preserve the qualifier
   and distinguish defaults from limits, ordered pairs from sets, and declared
   fields from returned values.

   Before writing a rule in a label or card, try one counterexample in the
   code you read. If two subscribers exist, does the first slow one pause
   the producer or must both be slow? For a grouping rule, keep the primary
   key fixed and vary a secondary field. Follow errors through the outer
   handler. A rejected operation may reach the caller as an error field in
   a successful response. Keep the verified condition beside its action
   and omit unsupported extra detail.

5. **Name uncertainty.** Resolve open questions in the next relevant source
   range or qualify the claim where it appears. For example, “Calls
   `writeFile` here. Durability is unknown.” A package name or config value
   alone cannot establish what runs.

Stop exploring when every requested responsibility, relationship, and boundary
has supporting source entailment and the remaining unknowns cannot change that
coverage. There is no node, edge, citation, view, card, or boundary count to
hit. Do not add a summary step merely to signal completion.

Batch independent relevant files when known. Read source excerpts with their original
line numbers (for example, `nl -ba <file> | sed -n '40,90p'`). Copy citation
start and end lines from the displayed source, including the actual final line
when an excerpt reaches EOF. Each additional read should answer
an unresolved question that can change the diagram. Reuse concise facts and
their source ranges already verified in this task; across revisions, recheck
the affected entry points, configuration, dependencies, and evidence.

## Evidence by diagram type

Only the primary elements carry `sources`, at most three ranges each:
Architecture components, Workflow, Dataflow and Tree nodes, Sequence
participants, Lifecycle states, ERD entities, Class types, Timeline events and
Waterfall spans. Relationships, messages, flows and transitions have none: cite
the call, write or transition site on the element that owns it (the caller, the
writer, the state being left) and keep further evidence in a note or card. A
folder node cites its own README or entry file, or else the file that defines
or runs it. A directory-only reference such as `{"path":"src/cli"}` is also
accepted for a folder or source boundary. It verifies only that directory at the
pinned revision, has no `line` or `end_line`, and links to the forge's tree view;
it does not establish behavior or verification of every descendant. `.` names the
repository root; a leading `./` and one trailing `/` are normalized, while
internal dot/parent segments remain forbidden. Use a file and inspected lines
for behavioral claims. A Timeline event cites a file at the pinned revision that records
it, such as a changelog entry, and takes its time from a tag or commit in that
history, or noon local time for a date-only record. A tag or commit outside
that history is not citable. Say either in a card. A Waterfall without a
recorded trace uses `meta.evidence: "illustrative"` and keeps its durations
labelled as such; do not run the project only to time it.

For a physical ERD, identify the target database version and whether it is
fresh or upgraded. Follow the initialization entry point through reachable
migrations. A version stamp can skip an old migration, and later steps can
drop or rename columns. Check the complete column and key lists against that
effective schema. If using a schema probe, use an isolated disposable database
and keep it separate from user data.

When finalizing a native diagram with `--repo-root`, read
`repositoryReferences` in the summary. Its revision and count identify
the pinned source ranges Archify checked. If it reports `not-declared`,
add the missing pin and citations before delivering a repository-backed
diagram. Reading the cited code establishes what each arrow means.

## Check the reader's answer

With the finished diagram open, answer the original question using only what a
reader can see. For a topology arrow, say who initiates the connection, who
receives it and what crosses it. If the receiver forwards the operation, show
that handoff or explicitly label the link as logical. For a branch, say what
selects it. For a question about where an output comes from, follow its inputs
in the direction they travel. For example, a stored result supplies the report
generator, which writes the report. If an arrow depicts a read request, label
the operation so the reader can distinguish that request from the returned data.
Compare the answer with the source that implements it. A qualifier
in a card cannot fix an arrow that points at the wrong process.

When independent review is available and allowed, give a fresh reader the
original question, the rendered diagram and access to the pinned repository.
Ask them to write their reading before opening the implementation, then flag
any concrete contradiction or ambiguity that changes their answer. Otherwise
do the same check yourself. Correct material discrepancies in the editable
input and review the resulting diagram after the next complete finalize.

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
