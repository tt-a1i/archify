# Kotlin source analysis

From the `archify/` package directory:

```sh
node bin/archify.mjs code-analysis check /path/to/kotlin-repo --language kotlin --out out/kotlin
```

The diagram workflow accepts the same `--language kotlin`. When the scan finds
Kotlin alongside another supported language, Kotlin is eligible for automatic
selection if the root holds `pom.xml`, `build.gradle(.kts)` or
`settings.gradle(.kts)` — the same project markers as Java. If the build
marker is only in a subdirectory, use `--language kotlin` explicitly. The run
reports omitted other-language files.

The adapter reads captured UTF-8 source with a tolerant Kotlin lexer and
recursive-descent parser written for Archify. It does not run the Kotlin
compiler, Gradle builds, annotation processors or an LLM, and it needs no
Kotlin or Java SDK. Broken or unsupported files stay in `files` and
`parse_errors` and contribute no dependencies or function metrics.

## What is parsed

Packages, imports (aliases and wildcards), classes, interfaces, objects,
companion objects, enum and annotation classes, typealiases, primary and
secondary constructors, init blocks, member and top-level functions and
properties, extension functions and properties, generic type parameters and
bounds, supertypes, expression bodies, string templates, raw strings and
nested block comments. Local declarations inside bodies are indexed so their
evidence is attributed under `<locals>` and never double-counted.

## Dependencies

Declarations, rather than directory layout, map canonical type names to
files. Resolution order for a type reference is lexical: type parameters and
local classifiers shadow and never denote analyzed types; nested classifiers
of enclosing classifiers are in scope (ones inherited from a superclass are
not resolved); explicit imports bind their alias or last segment; same-package
classifiers follow. Constructor invocations are type references, not calls.

A name that nothing above binds resolves through wildcard imports when they
supply exactly one visible analyzed classifier; a second supplier would not
compile, and Kotlin's default imports rank lower. It stays unresolved when a same-package
file that did not parse appears to declare it, and inside a class that may see
a nested classifier of that name: its own or its companion's, one from an
analyzed superclass, or anything a superclass outside the analyzed sources could supply (`Thread` has
`Thread.State`). A same-package classifier in a file that is not captured at
all (excluded or generated) cannot be seen. Wildcard import declarations
themselves are never expanded into edges.

Member imports (`import pkg.Type.member` or a top-level member) resolve
through the owner type or the single file declaring that member.

## Build scope

Gradle builds are executable Kotlin/Groovy DSL and are never evaluated. Only
conventional source-set visibility is modeled: `src/main/kotlin` and
`src/test/kotlin` form main and test source sets; main cannot bind
declarations found only in test anywhere, and test source binds test
declarations of its own module only — Gradle project dependencies expose a
neighbor module's main source set, never its unit-test sources. Build modules
are bounded by `build.gradle(.kts)`, `settings.gradle(.kts)` or `pom.xml` markers.
Paired questions compare the sorted marker paths in `resolution.options.buildMarkers`.
Adding or removing a marker changes the observed resolution settings even
when no Kotlin source changes. The adapter never reads marker contents.
Dependencies, plugin-generated sources and build classpaths are honestly
unmodeled in v1, exactly the Java adapter's treatment of Gradle. Mixed
Kotlin/Java projects are analyzed one language at a time; cross-language
references resolve only inside the selected language.

## Complexity

Functions, constructors, init blocks, accessors and lambda-bearing property
initializers are measured on the same scale as the other adapters: base 1,
then `if`, loops, `catch`, `when` branch arrows (the `else` fallback does not
add a path), Elvis `?:` and `&&`/`||`. Records carry Kotlin PSI-flavored
definition kinds (`KtNamedFunction`, `KtSecondaryConstructor`,
`KtClassInitializer`, `KtProperty`) and exact source ranges with digests.

## Calls

`kotlin-static-lexical-v2` inventories lowercase/simple invocation sites in
measured bodies. An unqualified call can bind as `kotlin-scope-function` at
top level or inside one ordinary class or object without supertypes. Exactly
one captured same-scope declaration must match the name and fixed arity.
The enclosing function counts toward ambiguity. A sole self-match stays
unresolved, while an overload of a different arity can still bind.

Default or `vararg` parameters on any candidate prevent binding, as do
explicit imports, shadowing and classifier names. Receiver-qualified,
chained, generic and dynamic calls stay unresolved. These candidates do
not establish compilation, applicability or runtime dispatch.

Both saved and paired questions accept `.kt` entries. For saved questions,
recapture v1 facts before navigating calls or callers. That model excluded
the enclosing function too early and could select the wrong overload.

## Limitations

The parser is tolerant, not compiler-backed. Type inference, delegated
properties' resolution semantics, operator conventions, `invoke` convention
calls, implicit `it` lambdas, receiver types of extensions and standard-library
default imports are outside the binding model. References inside scopes with
local classifiers are marked uncertain and never guessed.
