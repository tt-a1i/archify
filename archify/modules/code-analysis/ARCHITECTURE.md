# Code Analysis Architecture

Code Analysis is an integrated Archify module. This document describes the implemented pipeline and its current boundaries. For startup commands, see [the usage guide](docs/USAGE.md).

## Entry point and lifecycle

From the installed `archify/` package directory:

```sh
node bin/archify.mjs start "/path/to/project" --ir architecture.json
```

(In a source repository checkout, `npm start -- "/path/to/project" --ir architecture.json` runs the same command.)

`bin/archify.mjs` dispatches `start` to this module's `bin/serve.mjs`. The legacy `archify code-analysis serve` command reaches the same implementation. The unified entry supplies a temporary output directory when `--out` is omitted.

Without `--ir`, opening the URL starts the standalone workbench and Atlas.
`prepare` runs the same analysis once, writes a portable report and exits.
Both commands use `bin/analysis-session.mjs` to deliver the optional diagram,
run the worker and publish the result. Only `bin/serve.mjs` starts an HTTP server.
With `--pr` or `--base` and `--head`, the workbench compares two pinned
Git snapshots. See [commit review](docs/USAGE.md#offline-review-of-two-local-commits).

With `--ir`, the server first invokes Archify's `deliver architecture` command with the authored JSON. If the input pins repository evidence, delivery checks it against the project's Git repository. Delivery failures stop startup before a page is served.

The server serves the diagram on a loopback address with a Code Analysis button. Source extraction starts only when the reader clicks that button. Each analysis runs in a child process (`bin/analyze-run.mjs`), so the server stays responsive. Concurrent requests share a pending analysis, and the latest successful result is returned until the reader clicks **Re-analyze**. That runs a new analysis, which replaces the result only when it succeeds; the page then reloads and opens it. A failed analysis leaves the last good result and can be retried. Each run reads the config file again; only a changed architecture JSON requires a server restart.

`POST /task` (same origin and token checks) builds an AI optimization task for finding ids of the current result and checks its evidence against the working tree. The request carries finding ids only; the result directory and repository root are fixed by the server.

`archify code-analysis check` (`bin/check.mjs`) extracts facts, builds the
graph and evaluates rules for terminal or CI use. Supply `--ir` to check
component mappings as well. The command exits non-zero when an open
finding reaches the configured severity.

`archify code-analysis task` (`bin/task.mjs`) builds an AI optimization task from a finished run's `findings.json` and `raw-facts.json` (`lib/task.mjs`) and optionally checks its evidence against the working tree (`lib/evidence.mjs`).

With `--question`, it instead prepares single-entry source orientation without requiring a finding (`lib/explain.mjs`, `lib/question-calls.mjs`). This mode checks captured source identity, direct imports and supported call locations, then points to the host Agent's [function analysis workflow](docs/FUNCTION-ANALYSIS.md). It does not run semantic analysis or execute the analyzed project.

With `--base-root`, a question captures two fresh roots using the same
configuration and the entry file's adapter (`lib/change-question.mjs`).
It compares definitions, call references and module imports separately,
retaining resolution inputs and coverage limits. It neither infers renames
nor saves a raw-facts directory. See the [capability matrix](docs/LANGUAGE-REFERENCE.md#capability-matrix)
for the distinction between extraction and question support.

`verify-change` checks an exported finding task against retained analysis
history. `drift` compares JS/TS dependencies at two commits against an authored
architecture, and `verify-drift` checks a drift task against a follow-up report.
`import-review` collects GitHub PR review comments for C7 import.

## Analysis pipeline

`lib/analysis.mjs` provides the three data stages and `overlay/page.mjs` runs them and adds the fourth for a delivered page:

1. **Extract facts** (`extract/`): select one adapter and capture source, dependencies, measured functions, call facts and unresolved scope. JS/TS uses the TypeScript Compiler API, Python a transplanted Pyright parser, Java `java-parser` and Kotlin a tolerant source parser. Go and Rust use bundled helpers compiled with local toolchains. C and C++ use libclang with a compilation database.
2. **Build the module graph** (`graphs/module.mjs`): group files by explicit configuration, package boundaries, or directory depth (Java: build modules, or packages in a single-module build); aggregate dependencies between modules; calculate file ownership and module metrics. Root-level files form individual modules. Test and generated roles are excluded by default and counted in the output.
3. **Evaluate rules** (`evaluate/`): check import cycles, module coupling cycles, hubs, concentration, function complexity and configured architecture boundaries. Optional [C6](docs/USAGE.md#duplicate-code-c6-optional) runs jscpd on supported captures. [C7](docs/EXTERNAL-DIAGNOSTICS.md) imports external diagnostics. Java cycles describe structural dependencies, without inferring class initialization risk. Findings include severity, subjects, and supporting evidence. Configured rule suppression is counted in the summary.
4. **Build the analysis view** (`overlay/inject.mjs`): present findings and source navigation in the workbench. With `--ir`, map authored components to code modules using source references or an explicit mapping and add the view to a copy of the delivered page.

The orchestrator validates intermediate data against JSON schemas. It also checks that supplied raw facts and module graph data agree on repository metadata, file ownership, and dependency aggregates.

For the conditional-null boundary in exact in-root JavaScript package imports/self exports, a bounded snapshot-backed selector preserves blocked, no-match, invalid, selected and unsupported outcomes before the usual source-boundary checks. It is not a Node loader; unsupported affected forms remain unknown. TypeScript/type-only resolution and unrelated keys retain their existing policy; see [Module resolution](docs/TECH-GUIDE.md#module-resolution).

## Python call facts

Current `python-source-v3` runs a transplanted Pyright tokenizer/parser in Node.
Archify's binding pass, import collector, metrics and bounded source type shapes
consume that tree. Full Pyright's Program, LSP, binder, evaluator and typeshed are
not shipped. `python-source-declaration` extends lexical calls to captured
receiver/signature declarations, source inheritance, bounded local flow, typed
decorator contracts and generic factories. Explicit dependency declaration inputs
can refine a receiver's type without adding project navigation targets. See
[Python implementation and bounds](docs/PYTHON.md).

Older captures retain their recorded bindings. `python-lexical-v1` handles
unique undecorated module functions and direct, unambiguous from-imports.
`python-lexical-v2` adds one explicit, unconditional re-export through a
second recorded import edge. The reader leaves ambiguous targets unresolved.

Python functions additionally carry `sourceRange`: exact def/async def through
AST end, one-based UTF-16 columns, exclusive end, SHA256 of the decoded slice
encoded as UTF-8. It excludes preceding decorators; paired comparison uses the separate
`definition.sourceRange` extent including owned headers. Saved question consumers verify this range
against exact unchanged source without TypeScript reparsing. Calls physically
inside it include defaults and nested bodies; these are source-contained sites,
not a caller graph or runtime dispatch. Imported target freshness remains
independent. A recognized fresh zero is known zero collected Calls; historical
Python/Java captures without their recognized model stay unavailable. New spans
are additive for current readers; older strict function schemas reject them.

## Java and Kotlin call facts

[Java](docs/JAVA.md#method-invocation-source-navigation) defaults to
`java-static-lexical-v5`. It follows bounded static calls, including explicit
class qualifiers, captured ancestry and direct Maven dependency routes.
[Optional JDK binding](docs/JAVA.md#optional-jdk-method-binding) selects
`java-static-lexical-v6`. Check `languageScope.semantic` for compiler coverage.
The source and full definition ranges support navigation and paired comparisons.

[Kotlin](docs/KOTLIN.md) records `kotlin-static-lexical-v2` candidates for
unqualified calls to a unique same-scope function of matching fixed arity.
Saved questions and fresh comparisons use these candidates. The v1 model
could mistake recursion for a call to another overload, so its targets
are unavailable for navigation.

## JS/TS call facts

`js-ts-lexical-v6` records `CallExpression` sites in parse-valid implementation
files. The TypeScript checker identifies declarations, direct `const` function
initializers and stable imports, including explicit ESM forwarding paths
(`calls[].via`). Static destructured CommonJS `require` can reach a unique
exported function. Dynamic dispatch, star forwarding and CommonJS re-exports
remain unresolved. Constructors and tagged templates are outside the inventory.
See [bounded ESM and CommonJS call targets](docs/TECH-GUIDE.md#bounded-esm-and-commonjs-call-targets).

Parameter-default calls remain unresolved when the checker reports a declaration inside that same function's body: the body scope is unavailable to the initializer. This includes destructuring defaults and closures created in an initializer. Valid outer/import bindings and declarations within initializer-created function scopes retain their usual resolution; the adapter does not attempt to rebind a rejected body target to an outer declaration.

Call and target positions are one-based UTF-16 coordinates; call ends are exclusive. Chained calls can share a start and have different ends. Semantic checks verify source bounds, measured functions and recorded static import edges, without rerunning binding analysis. `symbols` retains Python binding-order semantics; `unresolved` counters still count imports. Call records are distinct from the import edges used to build the module graph. Question orientation reads up to 40 records in the selected source range, including nested bodies, and reports total/included/omitted counts. Missing or unknown call models leave coverage unavailable, even for a numerically familiar adapter revision. Original facts stay intact; current navigation requires matching source text and no parse errors, checked separately for imported targets. These checks do not re-resolve imports after configuration or other source changes.

Recognized older call models keep their original binding scope. The reader
does not reinterpret older captures under v6. Check `calls.coverage` and
`calls.bindingCoverage` before using a count or following a target.

## Current findings and presentation

Import evidence distinguishes relevant loading conditions such as lazy, conditional, and type-only imports. Findings describe static structure and potential loading risks; they do not prove a runtime failure or certify safe execution.

The analysis layer uses one reading column for the project overview, component pages, problem pages, and source pages. Desktop layouts reserve space beside that column for the architecture canvas; narrow windows show one reading page at a time and offer a View diagram / Show analysis toggle. Back buttons return to the previous page. Overview priorities include source locations and possible maintenance impact. Problem pages show the observed facts, up to two nine-line code excerpts, a suggested next step, and an expandable AI task preview. Relationships, metrics, and full rule evidence remain expandable. Function source views highlight the measured range as well as the selected line.

The AI task preview uses the shared task generator's Markdown. Live pages request it from the authenticated local server and recheck evidence before copying or downloading. Static reports embed captured tasks and explicitly state that the current source has not been checked. A network failure can fall back to that labeled snapshot; an HTTP rejection remains an error requiring retry or re-analysis. Clipboard failure selects the preview for manual copying. Exporting a task does not modify source files. Comparisons say “no longer detected”; incompatible or unknown comparison context is shown with its reasons rather than claiming a fix.

Source references with line numbers show a nine-line context window and highlight the cited line. References without a line number show a twelve-line file preview, explicitly labeled as opening lines rather than finding evidence. Readers can switch to the full captured file and back; excerpt lines wrap, while full-file mode retains original formatting. Unmapped modules retain their file evidence even without a component on the architecture diagram. Related components are highlighted and can be located using the Viewer camera while preserving the desktop zoom. The Code Analysis button toggles the layer after analysis succeeds.

## Files and responsibilities

- `bin/`: command dispatch, analysis workers, report preparation and the live server.
- `config/`: default source inclusion, exclusions, and file-role patterns.
- `extract/py/`: Python extraction and adapter integration.
- `extract/ts/`: JavaScript and TypeScript extraction.
- `extract/java/`: Java parsing, conservative source dependency resolution, and method/constructor metrics. See [Java support](docs/JAVA.md).
- `extract/kotlin/`: Kotlin parsing, type dependencies, lexical calls and complexity.
- `extract/go/`, `extract/rust/`, `extract/c/` and `extract/cpp/`: project and translation-unit analysis with [external tools](docs/LANGUAGE-REFERENCE.md#capability-matrix).
- `core/`: dependency-free helpers every stage shares (structured diagnostics, glob matching, exact source ranges and line-range digests), imported through `core/index.mjs`. It imports no stage and no third-party package.
- `extract/shared/`: file walking, file roles and Git metadata for the adapters. Its `diagnostics`, `glob`, `source-range`, `schema` and `semantics` files only re-export `core/` and `schemas/` so adapters keep one local import path.
- `graphs/`: module grouping and dependency aggregation.
- `evaluate/rules/index.mjs`: the rule registry; a new rule is its own file plus one line here.
- `evaluate/rules/coupling/`: import-cycle, module-cycle, hub, concentration, internal-leak and low-resolution rules. Cycles are errors; see [Severity levels](docs/USAGE.md#severity-levels).
- `evaluate/rules/architecture/`: opt-in layer boundary rules declared in the config.
- `evaluate/rules/complexity/`: shared function complexity and nesting thresholds; measurements come from each language extractor.
- `evaluate/rules/redundancy/`: the duplicate rule and its optional jscpd runner. `evaluate/` does not import `lib/`; callers import duplicate helpers from `evaluate/index.mjs`.
- `lib/`: the data stages (extract → graph → evaluate), config merging, intermediate-data checks, review (`review.mjs`: baseline, run comparison and comparability), AI tasks (`task.mjs`: task model and Markdown rendering) and evidence checks (`evidence.mjs`: captured source against the working tree).
- `bin/check.mjs`: headless analysis for terminals and CI; `bin/task.mjs`: AI task export and evidence check; `bin/analyze-run.mjs`: one analysis run in a child process for the server.
- `overlay/`: mapping and browser presentation; `overlay/page.mjs` is the whole analysis for one delivered page; `overlay/client/` holds the browser scripts and styles as plain files, inlined at build time by `overlay/client-assets.mjs`. `overlay/` builds on `lib/`, never the reverse.
- `overlay/atlas.mjs` projects analysis results into the Atlas data. `overlay/atlas-view.mjs` combines the shared `atlas-2d.mjs` view with the 3D client for authored diagrams. The standalone GitHub Action selects the 2D view for every run.
- `schemas/`: raw-facts, module-graph, findings, baseline, and AI task contracts, with their validator (`validate.mjs`) and the cross-reference invariants a JSON schema cannot express (`semantics.mjs`), imported through `schemas/index.mjs`.
- `test/`: regression tests, small source fixtures, and expected extraction results.
- `docs/`: usage and technical documentation.

## Outputs

With `--ir`, `<out>/architecture.html` contains Archify's delivered artifact. The server adds its startup button to the served response without overwriting that artifact.

After successful analysis, `<out>/analysis/` contains:

- `raw-facts.json`
- `module-graph.json`
- `findings.json`
- `review.json` (baseline status and comparison with the previous run)
- `overview.json`
- `repo.analysis.html`

Each run is written to a fresh staging directory inside the output lock. Once the return data is readable, the current result moves to `<out>/analysis.previous/` and the candidate becomes `<out>/analysis/`. A successful rollback restores both completed reports if publication fails.

`check` also stages its complete output before publishing. Report publication and workbench review saves share an output-directory lock, covering the choice of automatic comparison through publication. Workers write to directories prepared by the lock owner. A retry discards staging before publication only after it can establish that the writer exited.

The Linux lock label binds the writer to the current boot and PID namespace. When a PID remains visible, comparing start times requires a matching time namespace and a procfs view for the same PID namespace. A different or unverifiable identity, including a legacy lock label, leaves the lock in place. On other platforms, share a writable output directory only within one machine and its process view.

An interrupted publication or a failed rollback retains the move plan and backups for recovery. A failed rollback records a terminal state so retries can report that recovery even while the workbench process is alive.

Prepared reports embed captured evidence for offline reading. Large live
working-tree views can load source on demand from the loopback server.
Rescanning requires a local process.

## Runtime dependencies and boundaries

The distribution bundles the Node parsers and schema validators. Python
extraction needs no Python interpreter. C/C++ uses Python clang bindings,
and Go, Rust, optional Java compiler binding and C6 have separate
[tool requirements](docs/LANGUAGE-REFERENCE.md#capability-matrix).
Opting into a project TypeScript SDK [runs that SDK in the analyzer](docs/TECH-GUIDE.md#project-sdk-and-configuration).

The local server checks the request host, origin and per-server token.
The analyzer does not run the target application or call an LLM. Finding
tasks use fixed templates. Applying edits and checking runtime behavior
remain separate work. A working-tree snapshot can include uncommitted
source. Git HEAD gives context, while the snapshot digest identifies the
capture. Source comparisons, duplicate blocks and bounded call candidates
cannot establish complete runtime impact, test coverage or a safety score.

See [Go](docs/GO.md) and [Rust](docs/RUST.md#current-call-model-and-trait-impl-candidates)
for interface and trait evidence. Candidate declarations can guide source
reading even when runtime dispatch remains unknown.
