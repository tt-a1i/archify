# Language Reference

Each run selects one language. Run these commands from the repository root. The
JavaScript/TypeScript, Python, Java and Kotlin examples use checked-in fixtures and do
not build or execute the fixture projects. Go and Rust use a project path you
supply because those adapters require their respective project metadata and
installed toolchains.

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
`{"python":{"targetVersion":"3.11"}}` in the analysis config to select an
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
boundaries.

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

## PHP

```sh
node archify/bin/archify.mjs code-analysis check archify/modules/code-analysis/test/fixtures/php-basic --language php --out out/php --fail-on never
```

PHP analysis requires an installed PHP 8.0+ CLI and uses its own tokenizer on
the captured text; the project is never executed. The adapter records
`require`/`include` paths built from literals, `__DIR__` and declared
constants, class references through namespaces and `use` imports, calls to
global functions declared in other files, and function complexity. The fixture
includes a variable include kept as unresolved evidence and a malformed file
reported as a parse error. See [PHP support and limitations](PHP.md).

## Evidence

For every language, `raw-facts.json` records parsed files, source locations,
language-specific facts and unresolved or excluded scope. `findings.json`
records the selected adapter, rule versions, configuration digest and coverage.
A clean run only describes the checks that ran; it does not establish that
unmodeled dependencies or runtime behavior are absent.
