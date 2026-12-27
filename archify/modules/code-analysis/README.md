# Code Analysis

Start Archify with `node bin/archify.mjs start "/path/to/project" [--locale zh-CN]` from the installed `archify/` package directory. Open the printed URL for the standalone workbench and Atlas. Add `--ir architecture.json` to keep the authored diagram plus the existing click-to-analyze dual view. Use `--out` to choose an output directory; otherwise artifacts go to the system temporary directory. The equivalent `code-analysis serve` command remains supported. (In a source repository checkout, `npm start -- "/path/to/project" [--locale zh-CN]` runs the same command.)

[Quick start](docs/USAGE.md) · [Language capability matrix](docs/LANGUAGE-REFERENCE.md#capability-matrix) · [Source questions](docs/FUNCTION-ANALYSIS.md)

To investigate a requested GitHub PR, add `--pr <URL-or-number>` to the same `prepare`, `start` or `serve` flow. Numeric PRs use the local origin or explicit `--repository OWNER/REPO`; `--scope` selects a repository-relative directory. Both pinned sides use the existing analyzer, workbench, locale, evidence and task pipeline. See the quick start for comparison and source-capture limits.

[External diagnostics (C7)](docs/EXTERNAL-DIAGNOSTICS.md) — import existing ESLint, Ruff, SARIF and GitHub review results; browse/filter them with source coverage and evidence; export tasks and accept/revoke baseline decisions in the CLI or local viewer. Static reports retain reading and captured task export.

Imported lint errors default to warning; info stays info and the original source
level is retained. Set `external.severity: "source"` explicitly for original
error/warning/info mapping, which can show open errors in red and fail
`--fail-on error`. AI review is always warning. The CLI's default
`--fail-on warning` is unchanged. Switching an earlier source-mode import to the
new default requires baseline re-review; comparisons across that policy change
are incomparable and cannot be used for `--new-only` gating.

Code Analysis is Archify's integrated static code analysis module, imported from
Bauify (commit 4bb811c) and maintained here. It reads source dependencies
(JavaScript, TypeScript, Python, Java, Kotlin, Go, Rust, C and C++), folds files into
modules, checks import cycles, coupling, function complexity and configured
architecture boundaries, and presents a standalone workbench with Atlas. An
optional authored architecture diagram remains unchanged and can be aligned
with the same analysis.

Its review workflows share the same extraction and graph pipeline:

- **A prepared investigation** (`prepare`): `code-analysis prepare <repo-root> --out out/project [--locale zh-CN|zh-TW] [--ir architecture.json]` writes `out/project/analysis/repo.analysis.html` with captured AI tasks and exits. Open the file to start on the overview. The reader follows `--locale`, then optional `meta.locale` (`zh-CN`, `zh-TW` / `zh-Hant` / `zh-HK` / `zh-MO`, or English fallback); no server stays running. See [Agent entry and investigation](docs/USAGE.md#agent-entry-and-investigation) for natural Skill delivery and restarting for comparison after edits.

- **On the diagram** (`start --ir` or `serve --ir`; `npm start` in a source checkout):
  1. **Archify delivers the authored diagram** (`archify deliver architecture …`),
     exactly as it would without this module.
  2. The delivered page is served locally with one extra toolbar button,
     **Code Analysis**.
  3. **Clicking the button runs the analysis** — source extraction, module graph,
     rules, overlay — and switches the page to the analysis view. Nothing is
     analyzed before the click. From then on the same button shows or hides the
     layer; **Re-analyze** on the overview runs the analysis again after code or
     config changes, without a restart.
- **In a terminal or CI** (`check`): the same analysis without a diagram (or with
  optional `--ir` / `--map` to verify diagram-to-code component mapping and
  undeclared component imports headlessly), with a baseline, a comparison with the
  previous run, and an exit code.
- **Review architecture drift** (`drift`): compare two local Git commits against one authored diagram for a JS/TS project. Review newly observed component imports, open pinned evidence, and download an edge-specific Markdown handoff. See [architecture drift review](docs/USAGE.md#review-architecture-drift-between-two-commits).

Use `task` to export findings as Markdown or JSON and check their evidence
against current files. After edits, `verify-change` checks a finding task
against a new analysis and `verify-drift` checks a drift task against a
follow-up comparison. `import-review` saves GitHub PR review comments for
[external diagnostics](docs/EXTERNAL-DIAGNOSTICS.md).

`check --json` includes an `investigation` with ranked leads, source locations,
task commands, module hotspots, cross-module edges and rule counts. Use
`--out` to save the evidence for a [first look](docs/USAGE.md#first-look-at-an-unfamiliar-repository).

For a [source question](docs/FUNCTION-ANALYSIS.md), `task --question` prepares
entry ranges, imports and bounded call references. Pass the matching analysis
directory for saved facts. Adding `--base-root` instead captures a fresh
[before/after pair](docs/FUNCTION-ANALYSIS.md#change-questions).
The Agent reads the source and answers the question. Check the
[capability matrix](docs/LANGUAGE-REFERENCE.md#capability-matrix) before choosing an entry.

JS/TS analysis defaults to `typescript.sdk: "bundled"`. The bundled compiler
follows project configs and references without executing code from the analyzed
checkout. For a trusted project, set `typescript.sdk` to `"auto"` to discover
installed SDKs, or specify a validated TypeScript package directory. Both opt-ins
execute code from the selected TypeScript package in the Archify process.
Set `typescript.requireProjectSdk: true` with an opt-in to reject bundled fallback.
A capture can use different SDKs for different subprojects in `"auto"` mode.
`raw-facts.json`, check receipts and findings record SDK provenance and project
ownership. See [project SDK and configuration](docs/TECH-GUIDE.md#project-sdk-and-configuration).
All sources selected by Archify are analyzed: files outside configured Programs
enter inferred projects. A config `exclude` changes project membership, while
Archify's own include/exclude controls capture. The [alignment ledger](docs/TS-UPSTREAM-LEDGER.md)
separates official engine comparisons, migrated observations and remaining product differences.
Shared Program members remain available for call analysis even when their facts
belong to another default project; each source is still recorded once. See the
[ts-pattern acceptance](docs/TS-REAL-PROJECT-ACCEPTANCE.md) for the verified improvement.

Optional [C6 duplicate detection](docs/USAGE.md#duplicate-code-c6-optional) uses a
separately installed jscpd 5.4.3 executable with the adapters in the
[capability matrix](docs/LANGUAGE-REFERENCE.md#capability-matrix) marked for C6. C6 preserves
both source locations, scan coverage, baselines and AI task evidence. It is
disabled by default and does not replace dependency or function analysis.

From the `archify/` package directory:

```sh
node bin/archify.mjs code-analysis serve /path/to/repo --ir architecture.json --out out/analysis --language py
```

The module's Node parser and schema packages (typescript, java-parser, xmldom
and Ajv with SARIF draft/format support) ship pre-bundled in
`modules/code-analysis/vendor/`, so no install step is needed; in a source repository checkout, maintainers
regenerate them by running `pnpm run build:vendor` from `archify/modules/code-analysis/`
after changing those pinned versions. Open the URL the command
prints and keep the process running. Options:
`--language ts|py|java|kotlin|go|rust|c|cpp` (choose explicitly for a mixed-language root), `--map overlay-map.json`
(`{"componentId": ["moduleId", …]}` when the IR's `sources` do not say which
modules a component stands for), `--config file.json` (thresholds, include /
exclude, roles), `--quality standard|showcase` (passed to `archify deliver`).
Use `--baseline baseline.json` to retain review decisions at a stable project
path; otherwise the local viewer writes `<out>/baseline.json`.
See [C and C++ source analysis](docs/C_CPP.md) for the compilation database
and parser prerequisites for `c` and `cpp`.

With `serve --ir`, output under `--out` includes `architecture.html` (Archify's artifact, untouched) and,
after the click, `analysis/raw-facts.json`, `analysis/module-graph.json`,
`analysis/findings.json`, `analysis/review.json`, `analysis/overview.json` and
`analysis/repo.analysis.html` — the delivered page plus the appended analysis
layer, self-contained. `analysis/view-context.json` retains the original view
mapping and scope so review decisions can rebuild that captured page without a
new analysis. Click **Re-analyze** for a fresh analysis after changing
source code or the `--config` file; only a changed architecture JSON needs a
restart. The previous run is kept in `analysis.previous/` and compared with.

The local process exists because a standalone HTML cannot run the source
extractors. It listens only on loopback and accepts analysis requests
only from its own page; browser requests cannot select repository or output
paths.

[Python analysis](docs/PYTHON.md) runs in Node using a transplanted Pyright
parser. It reads the source without executing it or needing a Python interpreter.

Java analysis runs in Node without a JDK by default. It captures type
dependencies and measures method and constructor complexity. Static calls can follow
direct Maven routes with POM evidence. The analyzer does not build the project
or resolve a full classpath. See [Java support and limitations](docs/JAVA.md)
for optional JDK 17+ binding.

[Kotlin](docs/KOTLIN.md) captures `.kt` dependencies, function complexity
and lexical call candidates in Node. Both question modes accept Kotlin.
C6 duplicate detection remains unsupported.

Go source investigation supports root-module packages, function definitions and conservative direct function bindings. It requires Go 1.18+; build conditions, exclusions and incomplete typing are explicit. See [Go source scope and limitations](docs/GO.md).

Rust source investigation uses Cargo/rustc 1.71+ and a bundled source helper with
locked parser dependencies; its first run compiles that helper and may fetch
those dependencies. Captured Cargo metadata, cfg/features, omitted sources and
unknown dispatch remain explicit. See [Rust source scope and tooling](docs/RUST.md).

Findings describe the captured files and revision. Verify runtime behavior
separately. See [architecture](ARCHITECTURE.md) and the
[technical guide](docs/TECH-GUIDE.md).

In a source repository checkout, run the module tests from `archify/` with `npm run test:code-analysis`.
