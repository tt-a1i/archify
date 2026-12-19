# Language Reference

## Capability matrix

Choose one `--language` adapter per run. This table is the reference for
current captures. All adapters require Node.js. The last column lists extra
requirements for extraction, including fresh paired questions.

| Language (flag) | Extraction | Complexity | Call model | Single-entry `--question` | Paired `--base-root` entry | C6 | External tools and inputs |
| --- | --- | --- | --- | --- | --- | --- | --- |
| JS/TS (`ts`) | Imports and exports | Yes | `js-ts-lexical-v6` | Implementation, saved facts optional | JS/TS | Yes | None with bundled TypeScript |
| Python (`py`) | Package imports | Yes | `python-source-v3` | Saved `.py` | `.py` | Yes | None, parsed in Node without a Python interpreter |
| Java (`java`) | Type dependencies | Yes | `java-static-lexical-v5` by default, `java-static-lexical-v6` with `java.semantic` | Saved `.java` | `.java` | Yes | None by default, JDK 17+ for compiler binding |
| Kotlin (`kotlin`) | `.kt` imports and type references | Yes | `kotlin-static-lexical-v1` | No | No | No | None, no Kotlin compiler or JDK |
| Go (`go`) | Root-module packages | Yes | `go-source-direct-v4` | Saved `.go` | `.go` | Yes | Go 1.18+ and root `go.mod` |
| Rust (`rust`) | Local Cargo targets | Yes | `rust-source-direct-v15` | Saved `.rs` | `.rs` | Yes | Cargo/rustc 1.71+, root `Cargo.toml` and locked helper dependencies |
| C (`c`) | Active includes | Yes | `cpp-source-direct-v1` | Saved unit or header | `.c` | No | `compile_commands.json`, Python with matching clang bindings and libclang |
| C++ (`cpp`) | Active includes, including listed C units | Yes | `cpp-source-direct-v1` | Saved unit or header | `.cc`, `.cpp`, `.cxx`, `.C` | No | Same as C |

- **Complexity** covers measured functions in scope. Call models describe
  bounded source references in `raw-facts.json`. A model alone does not
  enable question mode or prove runtime dispatch.
- **Saved** means pass the matching analysis directory to `code-analysis task`.
  C/C++ headers also need `--context <translation-unit>`. Without saved
  facts, JS/TS orientation reports incomplete evidence (exit 1).
- **Paired** questions capture both roots afresh using one configuration and
  the adapter selected by the entry suffix. JS/TS declarations have incomplete
  definition coverage. See [source questions](FUNCTION-ANALYSIS.md).
- **C6** is off by default. Supported adapters require a separate **jscpd 5.4.3**
  executable for [duplicate detection](USAGE.md#duplicate-code-c6-optional).

Run the examples below from the repository root. The JS/TS, Python, Java and
Kotlin fixtures need no project build. Supply your own project for Go, Rust,
C or C++.

## JavaScript and TypeScript

```sh
node archify/bin/archify.mjs code-analysis check archify/modules/code-analysis/test/fixtures/ts-basic --language ts --out out/ts
```

`src/index.mjs` records static imports, re-exports, namespace imports and
literal dynamic imports. Function bodies and deferred imports remain distinct
from module-scope edges. The computed dynamic import in the fixture is retained
as unresolved evidence rather than guessed as a file edge. TypeScript uses the
project's captured `tsconfig` and path aliases; type-only imports do not become
runtime dependencies.

## Python

```sh
node archify/bin/archify.mjs code-analysis check archify/modules/code-analysis/test/fixtures/py-basic --language py --out out/py --fail-on never
```

The fixture can report warnings. `--fail-on never` keeps this demonstration
from failing the findings gate; it does not mean the default gate would pass.
The adapter records package-relative imports and measures functions. Namespace
packages and `__init__.py` package initialization affect dependency resolution.
The `py-basic` fixture includes malformed source and a namespace package to
show that parse failures and unresolved imports remain visible in coverage.
Python code is parsed in Node by a source subset transplanted from Pyright
1.1.414. The default language target is 3.14; set
`{"python":{"targetVersion":"3.11"}}` in the analysis config to select a
different syntax target (3.8–3.15). The host Python version and `BAUIFY_PYTHON` do
not affect extraction. Full Pyright remains a test reference, not a runtime
dependency. See [Python scope and migration](PYTHON.md).

## Java

```sh
node archify/bin/archify.mjs code-analysis check archify/modules/code-analysis/test/fixtures/java-basic --language java --out out/java --fail-on never
```

As with the Python example, `--fail-on never` demonstrates the analysis without
asserting that the default findings gate passes. The adapter records
unambiguous source-level type dependencies and method
complexity without running a JDK, Maven, Gradle or project tests. The fixture
includes declarations, imports and an external-supertype case whose inherited
member type is deliberately left unresolved. Java cycles are structural
dependencies; they do not claim class-initialization failure. See
[Java support and limitations](JAVA.md) for parser and resolution boundaries.
With [optional JDK binding](JAVA.md#optional-jdk-method-binding), check
`languageScope.semantic` for failed groups and compiler-selected targets.
The v6 label alone does not establish that the compiler ran successfully.

## Kotlin

```sh
node archify/bin/archify.mjs code-analysis check archify/modules/code-analysis/test/fixtures/kotlin-basic --language kotlin --out out/kotlin --fail-on never
```

Kotlin sources are parsed by a tolerant recursive-descent parser (no Kotlin
compiler or SDK required). Packages, imports with aliases, classes, objects,
companion objects, enum and annotation classes, typealiases, constructors,
init blocks, extension functions and properties, string templates and nested
comments are covered. Constructor invocations are type references, not calls;
Kotlin never inherits nested classifiers, so lexical resolution needs no
supertype analysis. Gradle source-set visibility (`src/main/kotlin` cannot
see `src/test/kotlin`) is modeled without evaluating builds. See
[Kotlin support and limitations](KOTLIN.md) for parser and resolution
boundaries. Inspect `functions` and `calls` in `raw-facts.json` for complexity
and unqualified, unique same-scope call candidates. Kotlin questions and C6
duplicate detection are unsupported.

## Go

```sh
node archify/bin/archify.mjs code-analysis check /path/to/go-module --language go --out out/go
```

Go analysis requires a root `go.mod` and an installed Go 1.18+ compiler. It
captures root-module source scope, function definitions and conservative direct
function bindings. Build selection, excluded files, parse failures and
incomplete typing remain explicit; it does not download modules or establish a
complete build or runtime call graph. See [Go support and limitations](GO.md)
for toolchain selection, commands and source-question examples.

## Rust

```sh
node archify/bin/archify.mjs code-analysis check /path/to/rust-workspace --language rust --out out/rust
```

Rust analysis requires Cargo/rustc 1.71+ and captures declared local workspace
targets, function ranges and bounded direct-reference evidence. Its first use
compiles the bundled parser helper and may fetch that helper's locked
dependencies; project build scripts and macros are not executed. Conditional
compilation, unsupported paths, macros and unresolved dispatch retain explicit
uncertainty. See [Rust support and limitations](RUST.md) for toolchain,
workspace, call-model and source-question details.

## C and C++

```sh
node archify/bin/archify.mjs code-analysis check /path/to/project --language cpp --config /path/to/analysis.config.json --out out/cpp --fail-on never
```

C and C++ require an existing compilation database, matching Python clang
bindings and an installed libclang. The adapter captures active includes,
source definitions and bounded direct-call navigation under each recorded
translation-unit context. See [C/C++ support and limitations](C_CPP.md) for
configuration, platform status, questions and unknowns.

## Evidence

For every language, `raw-facts.json` records parsed files, source locations,
language-specific facts and unresolved or excluded scope. `findings.json`
records the selected adapter, rule versions, configuration digest and coverage.
A clean run only describes the checks that ran; it does not establish that
unmodeled dependencies or runtime behavior are absent.
