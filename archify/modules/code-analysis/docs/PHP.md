# PHP source analysis

PHP support is experimental source investigation, not a project run or a complete impact graph. Select it through the normal CLI:

```sh
node archify/bin/archify.mjs code-analysis check archify/modules/code-analysis/test/fixtures/php-basic --language php --out out/php --fail-on never
```

## Toolchain

An installed **PHP 8.0+** CLI with the bundled tokenizer extension is required alongside Node. The adapter passes the captured source text to `extract/php/extract.php`, which uses PHP's own `token_get_all(..., TOKEN_PARSE)`. Archify therefore maintains no PHP grammar: the installed PHP decides what parses. `ARCHIFY_PHP` selects the executable. A missing executable produces `extract/php-unavailable`; a helper failure or timeout produces `extract/php-failed`, and unreadable helper output `extract/php-output-invalid`. The helper runs from its own directory with fixed arguments and receives the captured text on stdin. The analyzed project is never executed, included or autoloaded, and Composer is not used.

`config/defaults.json` does not list PHP. While the configuration keeps the default `include` list, adapter selection, coverage counts and the PHP adapter add `**/*.php` themselves, so the configuration digest of existing comparison receipts stays unchanged. A custom `include` list must name `.php` files explicitly.

Adapter selection now also counts `.php` files. A mixed tree in which PHP holds at least 90% of the matched sources selects PHP; below that, selection asks for `--language`. A Java or Kotlin tree without build markers keeps Java/Kotlin eligible when PHP is the only other language. CI jobs and baseline updates on mixed trees should pin `--language` so their scope cannot change.

## What is recorded

- **Includes.** `require`, `require_once`, `include` and `include_once` become `require` edges. A path built from string literals, `__DIR__`, `dirname(__FILE__)` and constants declared with `const` or `define()` is evaluated and matched against captured files. `__DIR__` inside a constant refers to the file that declares the constant. A path built from `__DIR__` is looked up exactly first; otherwise a path is matched first relative to the including file, then to the analysis root, then by a unique path suffix (an absolute deployment path such as `/srv/site/app/x.php` matches the captured `app/x.php`). A prefix constant that no captured file declares leaves only its literal tail, which must name exactly one captured file. A path that depends on a variable or a function call is recorded as `<computed>` (opaque) and never guessed. An include inside a function body is `lazy`; one inside a top-level control block or governed by a braceless `if`/`else` is `conditional`.
- **Class references.** `new X`, `X::`, `extends`, `implements` and `instanceof` are resolved through the file's namespace and `use` imports (including aliases and grouped imports) against classes, interfaces, traits and enums declared in captured files. They are recorded as `static` edges with the referenced names. `X::class` is a class-name string that never loads `X`, so it is recorded as a `typeOnly` edge and takes no part in import cycles or eager counts. Unknown, built-in and vendor classes add no edge.
- **Global function calls.** A call to a function declared at file scope in another captured file (including one wrapped in an `if (!function_exists(...))` guard) is recorded as a `static` edge named `name()`. A namespaced call falls back to the global function, as PHP does. Method calls (`$obj->m()`) are not bound.
- **Functions.** Named functions, methods and closures with a body are measured with the shared scale: 1 plus `if`, `elseif`, `for`, `foreach`, `while`, `case`, `catch`, `&&`, `||`, `and`, `or`, `??` and the ternary `?`. Nullable type markers (`?int`) are not branches. Nesting counts control blocks inside the function body. Abstract and interface methods have no body and are not measured.

## Configuration

Projects often define their path constants in a configuration file that is not PHP source of the analyzed scope (for example a versioned template of an unversioned `config.php`). List such files so their `const`/`define()` declarations resolve include paths; they are read, not analyzed:

```json
{"php":{"constantFiles":["config/paths.dist.php"]}}
```

Only repository-relative paths inside the analyzed root are accepted (`extract/php-config-invalid`); a listed file that does not exist fails as `extract/php-constant-file-missing`, and one that does not parse with the installed PHP as `extract/php-constant-file-invalid`.

## Limitations

- No type inference: method calls, dynamic class names (`new $class`), `call_user_func`, callable strings and magic methods are not resolved, so `calls` is empty and call-level source questions are unavailable.
- Composer/PSR-4 autoload maps are not read; class resolution uses declarations found in captured files only. A class declared twice keeps its first declaration.
- Alternative control syntax (`if: … endif;`) and braceless control statements do not add nesting; their branches still count toward complexity.
- Include resolution follows the captured tree, not PHP's runtime `include_path` or working directory.
- Import cycles are structural: with autoloading and deferred references they do not establish load-order failures.
