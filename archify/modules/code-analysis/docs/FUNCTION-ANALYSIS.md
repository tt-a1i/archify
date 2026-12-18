# Explain a function or feature

Use this workflow when the user asks what a source feature does, how its
inputs reach outputs, what its changes mean, or whether it needs improvement.
It accepts a question and an entry file, with an optional function name; a
finding is not required. `task --help` describes question mode and its options.

Single-entry orientation accepts JS/TS implementation files, or a .py/.java entry
captured in a saved analysis directory with matching Python/Java producer metadata.
Python/Java use captured function ranges and file dependencies. Fresh Python
`python-source-v3` facts supply source callsites, lexical targets and bounded
receiver/signature declaration targets (see [Python support](PYTHON.md));
fresh Java `java-static-lexical-v1` facts supply bounded method invocation navigation.
Fresh paired orientation below also supports captured named Python/Java definitions.
C/C++ saved orientation uses `cpp-source-direct-v1` and the captured compilation
database. Header entries require `--context <translation-unit>` from
`languageScope.fileContexts`; virtual and cross-unit calls remain unknown.

1. **Scope.** Before reading the path in depth, record the question, entry,
   acceptance questions and excluded areas. For a code change, pin full base/head
   revisions and keep each side in its own checkout; record author intent
   separately from the behavior inferred from source. Prepare orientation with
   `task --question … --entry … --root …`, passing an existing analysis directory
   when available. Read `scope`: distinguish the Git root, analysis root and
   captured facts files; root-external regions are indexed paths, not inferred
   responsibilities. Matching roots still leave language/filter/parse limits.
   Git scope may be unknown without preventing source reading.
   Completion: the scope is recorded and the orientation status
   is understood. Orientation is an intermediate result, not the final analysis.
2. **Locate.** Read the entry from the current root. Use a captured function
   range only when its file facts are valid and parseErrors is empty. Missing/changed facts require
   current-source discovery; refresh extraction before using old ranges or
   import edges as current facts. An invalid entry must be corrected. Completion:
   the actual entry is identified in current source and its identity recorded.
3. **Trace.** Follow the finite path needed for the question: callers/dispatch,
   inputs, branches, helpers, configuration and outputs. Inspect computed imports
   and subprocess commands in source; check target source when following them.
   Read `calls.coverage` and `calls.bindingCoverage` before using call locations.
   For JS/TS, the explicit `js-ts-lexical-v1` call model covers declarations, direct const
   arrow/function-expression initializers and relative static named imports to
   direct captured exports. The v2 model additionally binds relative default
   imports to direct default function declarations with one implementation body;
   default export expressions and re-exports remain unresolved. This consumer
   supports both versions without reinterpreting older facts.
   `adapterRevision` identifies extraction changes;
   it does not establish call capability, because different experimental branches
   have reused revision numbers for import-only extraction. Only `available` supplies
   usable records; absent/unknown call models, absent calls, changed entry
   text and parse errors leave totals unknown and records empty. An available
   zero means no collected call nodes in this source range, not no runtime
   calls (the JS/TS model excludes constructors and tagged templates).
   For the reverse direction, `importers` lists captured resolved imports into
   the entry file, and `callers` lists calls bound to the selected declaration's
   file, name, line and column. Without `--function`, callers covers bound targets
   anywhere in the entry file. Each list has its own 40-record limit and
   `total/included/omitted`; limits apply after reverse selection. Inspect each
   origin's freshness and use only a `navigation.location` with `status: valid`.
   Stale origins and forwarding paths keep their captured records and counts but
   do not provide valid navigation. Unknown historical call models keep caller
   totals unknown. These lists are captured source references, not a complete
   impact graph or proof of runtime dispatch. `directCaller` is supplied only
   where the original adapter captured it; an outer source range is not inferred
   to be the direct caller of nested calls.
   Older JS/TS facts without the marker remain readable, but require fresh
   extraction for call orientation even if their calls array is nonempty.
   Current Python `python-source-v3` inventories source calls using transplanted
   Pyright syntax code and extends targets to bounded receiver declarations.
   Historical Python `python-lexical-v1` inventories every `ast.Call` in parse-valid files.
   It binds only unique ordinary undecorated module-level definitions or explicit
   static from-import aliases to direct captured definitions. Attributes, classes,
   decorated targets, reexports, shadows and ambiguous bindings stay unresolved.
   Captured `functions[].sourceRange` stores exact UTF-16/end-exclusive positions
   and a decoded-source slice hash; this consumer verifies it without TS reparsing.
   The range starts at def/async def, excluding preceding decorators; defaults and
   nested bodies physically inside it are included. This does not establish
   execution or runtime identity. Paired definition comparison uses a separate full-header range described below.
   Fresh Java `java-static-lexical-v1` captures inventory method invocations,
   including nested types and lambdas in the selected range. Constructors and
   method references are excluded. `same-file-static-method` supplies a lexical
   source candidate for a bare identifier call to a unique explicit static body
   method with matching fixed arity in a top-level ordinary class without
   extends/implements. Overloads, varargs, explicit invocation type arguments,
   Object method names and nested/local/anonymous owners remain unresolved.
   It does not check argument type applicability or compilation; read source for
   runtime dispatch, reflection and providers. Java exact function columns
   exclude adjacent same-line methods. See [Java bounds](JAVA.md#method-invocation-source-navigation).
   Historical Python/Java captures without their recognized model remain unavailable
   with unknown totals; their empty arrays do not imply no calls.
   New marked facts require the updated raw-facts schema; older strict readers
   reject the additional field.
   Each `calls.records` item keeps its original `fact` and `factIndex` in the
   analysis directory's `raw-facts.json` calls array, tied to the snapshot in
   `calls.provenance`. Use full start/end ranges; chained calls can share starts.
   Original `fact.target` is captured evidence, not a current navigation promise.
   Use only `targetNavigation.location` when its status is `valid`. Same-file
   targets share entry freshness; imported targets are checked separately.
   Changed, missing, unverifiable or parse-error targets have `location: null`;
   read current source and refresh extraction before using those target ranges.
   Valid navigation checks captured target text and coordinates, not fresh
   resolution after other source/configuration changes. Refresh extraction before
   asserting current binding relationships. Uncaptured targets are not read or resolved.
   For JS/TS, `imported-function` covers relative non-type-only named imports to direct
   exports in v1/v2; v2 additionally supports the direct default function
   declarations described above. Namespace, package, CommonJS/dynamic and
   re-export paths remain unsupported.
   Follow valid `same-file-function` navigation as lexical declaration hints, including
   under reassignment. `same-file-function-initializer` points to the direct const
   initializer; a named function expression uses its measured inner name, which
   can differ from the variable name. This does not prove TDZ safety or execution.
   Wrapped initializers, let/var, aliases and parameter propagation remain unknown;
   unresolved reasons require reading the current callee,
   parameters, imports or assignments. Selected ranges include nested function
   and closure bodies, not just direct calls of the selected function.
   Current JS/TS measurements also record `functions[].sourceRange` for the implementation:
   one-based UTF-16 columns, an exclusive end, and a SHA256 of the captured slice.
   A position inside that range identifies the measured implementation. It does not
   prove runtime dispatch. JS/TS adapter revision 23 and later require `sourceRange`.
   Earlier JS/TS captures without it remain readable.
   Output includes the first 40 records in source order. Check total/included/
   omitted before drawing conclusions; use current source or raw facts to read
   the remainder. Entry freshness covers same-file targets only.
   Treat unresolved imports as coverage limits. Completion: every
   acceptance question has a source-backed answer or a named unresolved boundary.
4. **Check.** Select a few consequential claims and record expected outcomes
   before running bounded probes. Use project test-selection guidance. Record
   actual commands, results and untested branches. Recheck the files used before
   delivery; if they changed, update the analysis or mark affected claims stale.
   Entry freshness alone does not validate the rest of the report. For a change,
   locate and check source on each side, then run the same bounded inputs with
   expected base/head outcomes. Record dependency/environment reuse and its limits;
   a check against the current experimental tree cannot validate historical sides.
5. **Deliver.** Write the actual analysis with source links: responsibilities,
   inputs/outputs, main flow, key dependencies/configuration, failure exits,
   change semantics when relevant, and coverage limits. Separate tool observations,
   Agent interpretations and runtime observations. An improvement candidate needs
   an observed problem, smallest justified change and acceptance check; otherwise
   explicitly conclude that no change is justified. Completion requires this
   analysis and verification record, not the CLI's orientation or this checklist.

The tool checks file identities and locates captured facts; the host Agent owns
semantic interpretation. Report the analyzed revision and working-tree state.
A single run is neither independent validation nor an accuracy/cost benchmark.
A semantic explanation does not authorize implementing its proposed changes.

For saved Python/Java/C/C++ questions, pass the existing analysis directory and a unique
captured function qualname. For example, from `archify/`:

```sh
node bin/archify.mjs code-analysis task /path/to/python-analysis \
  --question "Where does this imported helper come from?" \
  --root /path/to/python-source --entry package/entry.py --function chosen
```

An ambiguous name remains an error. A Java qualname such as `Entry.chosen()` can
distinguish overloads; Python stubs may share the implementation's qualname, so omit
`--function` and inspect the file when no unique captured name exists. Imports
cover the whole entry file. A Python package edge does not identify the imported
object, and a Java type edge does not prove a runtime provider or call target.

## Change questions

For two existing source roots, prepare a fresh pair from the `archify/`
package directory:

```sh
node bin/archify.mjs code-analysis task \
  --question "How did language selection change?" \
  --base-root /path/to/base --root /path/to/head \
  --entry extract/index.mjs --format json --out /path/to/review/change.json
```

The output must be outside both roots. This path uses installed analyzer
dependencies and reads source without running the target application or changing
checkouts. The validated entry suffix selects JS/TS, Python (.py) or Java (.java) once for both sides, even in mixed-language roots. Both sides use that current extractor and one effective analysis
configuration (defaults, or one `--config` merged with defaults using the usual
analysis-config rules). It accepts uncommitted files; Git metadata is background,
while each snapshot digest identifies captured text. C/C++ paired questions select
`.c/.cc/.cpp/.cxx/.C` translation-unit entries and conservatively report changed
compilation database settings as partial. Existing analysis directories,
finding/verify options and `--function` are separate modes.

Read the orientation before following locations:

- `fileChanges` covers captured files of the selected entry language across both roots. Added/deleted files
  are normal results. Documents, excluded files and other languages remain outside
  this signal. `changedDefinitions`, `positionOnlyDefinitions` and
  `unpairedDefinitions` focus on the entry file; known references search all
  captured sources. An entry present on one side is supported.
  `definitionCoverage` reports each side explicitly. Captured declaration files
  have `declaration-file-unsupported` coverage and partial/exit 1; an available
  implementation file with zero measured functions is a different result.
- `outgoingImports` lists the entry file's imports on each side, separately from
  selected definitions. Each item preserves the original import `fact`, its
  side/snapshot `factIndex`, and `originStatus`. `targetNavigation` is separate:
  unresolved or external destinations have a null location and explicit reason.
  Preserve `kind`, `typeOnly`, `lazy` and `conditional` when interpreting a fact.
  Import relocation is source-reading evidence, not proof of execution timing.
- `moduleReading` is separate from function calls: each side lists captured,
  resolved imports/re-exports whose destination is the entry. Read the original
  fact's `kind`, `typeOnly` and `lazy` flags (absent flags mean false). These are
  dependency reading locations, not proof that a function executes or behavior
  is affected. `factIndex` addresses that side/snapshot's imports array. Navigation
  requires valid origin/entry source and unchanged resolution inputs; configuration
  differences retain the same binding-attribution limit. The unresolved-import
  count covers all captured sources, whose destinations cannot be assigned to
  this entry. Zero resolved references does not establish zero consumers.
- A unique file + qualified name + syntax-kind slot is a reading pair, not an
  enduring entity ID. Text differences include formatting and do not prove
  behavior changes. Equal function text with shifted positions is separate.
  Renames/moves are shown as unpaired or deleted/added, never inferred by name or
  similarity. Duplicate slots stay unpaired.
- Python/Java pair only captured named definitions with verified
  `functions[].definition: {kind, sourceRange}` metadata. The UTF-16, one-based,
  end-exclusive range includes owned decorators/annotations/modifiers and excludes
  preceding comments and the trailing newline. The SHA256 hashes the UTF-8
  encoding of the decoded source slice. Python `FunctionDef`/`AsyncFunctionDef`
  metadata is separate from the original `sourceRange`, which still starts at
  def/async def and remains the call target coordinate. In output, definition
  `line`/`column` retain that identity start; `definition.sourceRange` is the full
  comparison extent used by `textSha256`. Java uses the exact body-bearing CST
  method/interface-method/constructor/compact-constructor kind. Initializer and
  field-lambda metric records lack this metadata and stay unavailable; abstract
  and native bodyless declarations are not captured as definitions. Java qualnames
  include parameter spellings, so parameter changes can remain unpaired.
  Historical missing metadata or invalid range/hash is unavailable, never guessed
  from whole lines; `unavailableDefinitions` records bounded reasons and makes
  coverage partial. Java raw source offsets retain safe Unicode escape spellings;
  files requiring Unicode preprocessing remain parse errors.
- Non-TS side `resolution` has `coverage: not-applicable` and
  `model: captured-source-import-resolution`, plus the shared analysis config
  digest; it does not fabricate compiler reads/options. Its binding attribution
  is `source-import-model-only`, never matching runtime-environment evidence.
  Producers, revisions, language and call models must match across captures.
- For JS/TS, each side records source freshness, parse failures, compiler options and a
  digest of actually read configuration/package inputs. Root-relative options
  are normalized for comparison; extended configs and package metadata are
  included. Both sides compare presence and source correspondence for compiled
  outputs they both consulted. Configuration reads made only to predict outputs
  affect the comparison when both sides observed the path. Each side still
  rechecks those reads for freshness along with all observed output paths and
  workspace link targets after capture. Rebuilt contents alone do not count. `comparison.resolutionChanges` lists changed options with their values
  and changed configuration/package paths with per-side hashes, separately from
  source-file changes. Differences set `bindingAttribution: limited`: explain them before
  attributing changed bindings to source alone. Even irrelevant config-text edits
  conservatively trigger this limit. Added source candidates can change bindings
  with identical configuration.
- Parse failures or source drift produce `status: partial` and exit 1, retaining
  valid regions; this exit describes capture/configuration limits, not a finding
  gate failure. Affected definitions have no trusted locations. Original call
  `fact` records are captured evidence; use `knownReferences.items[].navigation`
  only when valid. Coordinates and factIndex belong to that item's side and
  snapshot. No saved raw-facts directory is produced by this mode; the selected
  records are embedded. Resolution-input drift suppresses call navigation.
- `knownReferences` and `unresolvedWithinSourceRange` expose call coverage.
  Current Python `python-source-v3` producers support bounded receiver and
  signature declaration anchors. Paired comparisons record differences in
  explicit dependency declaration hashes. See [the model limits](PYTHON.md).
  Historical matching Python producers with `python-lexical-v1` support direct-name lexical
  call evidence; decorated definitions can be paired even though decorated and
  method call targets remain unresolved. In-range unresolved sites use the full
  owned extent and can include decorator expressions and nested definitions.
  Matching Java producers with `java-static-lexical-v1` support bounded
  `same-file-static-method` source candidates and retain member calls as unresolved.
  These candidates do not check argument type applicability or compilation.
  Historical captures without a recognized model use `coverage: unavailable`,
  `total: null` and `omitted: null`, regardless of an empty captured calls array.
  Unknown models remain unavailable; adapter revision alone cannot grant coverage.
- Lists include total/included/omitted and are capped at 40 when available. Read relevant source
  beyond the cap. `unresolvedWithinSourceRange` includes nested closures;
  supported lexical references do not establish runtime callers, complete impact
  or risk. Freshness checks are bounded observations, not an atomic two-tree
  snapshot or a promise of future re-resolution.

Continue with **Trace**, **Check**, and **Deliver** above. In particular, read the
actual caller and relevant branches on both sides, then distinguish source-backed
interpretation from executed behavior. Completion requires a short analysis with
source references and named unknowns, not merely this orientation JSON.

For `python-lexical-v2`, one unique unconditional explicit from-import reexport may connect a call through its API module to the captured implementation. Read the two recorded static import edges for that path; aliases do not change the definition name. Longer/rebound/conditional/wildcard chains and runtime module initialization remain unproved. Saved v1 output retains its direct-only binding scope.

Rust `rust-source-direct-v3` retains prior direct/monomorphic coverage and adds `rust-specialized-inherent-source-candidate`: a bare path through an unbounded type-generic struct can identify one concrete specialization source function. Named type arguments in a nongeneric impl establish a source candidate only; applicability/inference, explicit generic call arguments, Self/aliases/traits/receivers and lifetime/const/bounded/defaulted owners remain unproved. Unsupported generic/receiver/otherwise competing inherent declarations keep selection unknown. The captured import resolver and source ranges are reused. Historical v1/v2 captures retain their original scope.
