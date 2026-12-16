<?php
// Archify PHP source helper. Reads {"files": {path: text}} on stdin and prints
// facts JSON: include/require edges, resolved class and global-function
// references between captured files, and per-function measurements.
// It only tokenizes the captured text (token_get_all); nothing is executed.
declare(strict_types=1);

const NAME_TOKENS = ['T_STRING', 'T_NAME_QUALIFIED', 'T_NAME_FULLY_QUALIFIED', 'T_NAME_RELATIVE'];
const INCLUDE_TOKENS = ['T_REQUIRE', 'T_REQUIRE_ONCE', 'T_INCLUDE', 'T_INCLUDE_ONCE'];
const CONTROL_TOKENS = ['T_IF', 'T_ELSEIF', 'T_ELSE', 'T_FOR', 'T_FOREACH', 'T_WHILE', 'T_DO', 'T_SWITCH', 'T_TRY', 'T_CATCH', 'T_FINALLY', 'T_MATCH'];
const BRANCH_TOKENS = ['T_IF', 'T_ELSEIF', 'T_FOR', 'T_FOREACH', 'T_WHILE', 'T_CASE', 'T_CATCH', 'T_BOOLEAN_AND', 'T_BOOLEAN_OR', 'T_LOGICAL_AND', 'T_LOGICAL_OR', 'T_COALESCE'];
const CLASS_TOKENS = ['T_CLASS', 'T_INTERFACE', 'T_TRAIT', 'T_ENUM'];
const NOT_A_CALL_BEFORE = ['T_OBJECT_OPERATOR', 'T_NULLSAFE_OBJECT_OPERATOR', 'T_DOUBLE_COLON', 'T_FUNCTION', 'T_NEW', 'T_FN', 'T_CONST'];
const TERNARY_TYPE_BEFORE = ['(', ',', ':', '|', 'T_PUBLIC', 'T_PROTECTED', 'T_PRIVATE', 'T_READONLY', 'T_STATIC', 'T_VAR'];
const SKIP_CLASS_NAMES = ['self', 'static', 'parent'];
// Prefixes a path evaluated from __DIR__ / dirname(__FILE__): relative to the analysis root.
const ROOT_MARK = "\x01";

/** Significant tokens as [name, text, line]; a close tag ends a statement like ';'. */
function significant(string $source): array
{
    $out = [];
    $line = 1;
    foreach (token_get_all($source, TOKEN_PARSE) as $token) {
        if (is_array($token)) {
            [$id, $text, $line] = $token;
            $name = token_name($id);
            if (!in_array($name, ['T_WHITESPACE', 'T_COMMENT', 'T_DOC_COMMENT', 'T_OPEN_TAG', 'T_OPEN_TAG_WITH_ECHO', 'T_INLINE_HTML'], true)) {
                $out[] = [$name === 'T_CLOSE_TAG' ? ';' : $name, $text, $line];
            }
            $line += substr_count($text, "\n");
        } else {
            $out[] = [$token, $token, $line];
        }
    }
    return $out;
}

function isName(array $t): bool { return in_array($t[0], NAME_TOKENS, true); }

/** Resolve a class or function name against the file's namespace and use imports. */
function qualify(string $name, string $namespace, array $uses): string
{
    if ($name[0] === '\\') return ltrim($name, '\\');
    if (str_starts_with(strtolower($name), 'namespace\\')) return trim($namespace . '\\' . substr($name, 10), '\\');
    $first = strtolower(explode('\\', $name)[0]);
    if (isset($uses[$first])) {
        $rest = substr($name, strlen($first));
        return $uses[$first] . $rest;
    }
    return trim($namespace . '\\' . $name, '\\');
}

/**
 * First pass: declarations every file can reference. A function or constant
 * declared inside a guard (if (!function_exists(...)) { ... }) still counts;
 * one declared inside a class or function body does not.
 */
function declarations(string $file, array $tokens, array &$classes, array &$functions, array &$constants, bool $classesAndFunctions = true): void
{
    $namespace = '';
    $stack = [];
    $pending = null;
    $paren = 0;
    $n = count($tokens);
    // By reference: an arrow fn would capture the empty stack by value and index every method as a global function.
    $global = function () use (&$stack) { return !array_intersect($stack, ['class', 'function']); };
    for ($i = 0; $i < $n; $i++) {
        [$name, $text] = $tokens[$i];
        $prev = $tokens[$i - 1][0] ?? '';
        if ($name === '(') $paren++;
        elseif ($name === ')') $paren--;
        if ($name === 'T_NAMESPACE' && isset($tokens[$i + 1]) && isName($tokens[$i + 1])) {
            $namespace = ltrim($tokens[$i + 1][1], '\\');
        } elseif (in_array($name, CLASS_TOKENS, true) && $prev !== 'T_DOUBLE_COLON' && ($prev === 'T_NEW' || ($tokens[$i + 1][0] ?? '') === 'T_STRING')) {
            // An anonymous class (new class) declares no name, but its methods are not global functions either.
            if ($classesAndFunctions && $prev !== 'T_NEW') $classes[strtolower(trim($namespace . '\\' . $tokens[$i + 1][1], '\\'))] ??= $file;
            $pending = 'class';
        } elseif ($name === 'T_FUNCTION') {
            $j = $i + 1;
            if (($tokens[$j][0] ?? '') === '&') $j++;
            if ($classesAndFunctions && $global() && ($tokens[$j][0] ?? '') === 'T_STRING') $functions[strtolower(trim($namespace . '\\' . $tokens[$j][1], '\\'))] ??= $file;
            $pending = 'function';
        } elseif ($name === 'T_CONST' && $global() && ($tokens[$i + 1][0] ?? '') === 'T_STRING' && ($tokens[$i + 2][0] ?? '') === '=') {
            $constants[$tokens[$i + 1][1]] ??= ['file' => $file, 'expr' => array_slice($tokens, $i + 3, expressionLength($tokens, $i + 3))];
        } elseif ($name === 'T_STRING' && strtolower($text) === 'define' && ($tokens[$i + 1][0] ?? '') === '('
            && ($tokens[$i + 2][0] ?? '') === 'T_CONSTANT_ENCAPSED_STRING' && ($tokens[$i + 3][0] ?? '') === ',') {
            $expr = array_slice($tokens, $i + 4, expressionLength($tokens, $i + 4));
            if ($expr && end($expr)[0] === ')') array_pop($expr);
            $constants[unquote($tokens[$i + 2][1])] ??= ['file' => $file, 'expr' => $expr];
        } elseif ($name === '{') {
            $stack[] = $pending ?? 'other';
            $pending = null;
        } elseif ($name === 'T_CURLY_OPEN' || $name === 'T_DOLLAR_OPEN_CURLY_BRACES') {
            $stack[] = 'other';
        } elseif ($name === '}') {
            array_pop($stack);
        } elseif ($name === ';' && $paren === 0) {
            $pending = null;
        }
    }
}

/** Number of tokens up to the statement end (';' or an unbalanced ')' / ','). */
function expressionLength(array $tokens, int $start): int
{
    $paren = 0;
    for ($i = $start, $n = count($tokens); $i < $n; $i++) {
        $name = $tokens[$i][0];
        if ($name === '(' || $name === '[') $paren++;
        elseif ($name === ')' || $name === ']') { if ($paren === 0) return $i - $start + ($name === ')' ? 1 : 0); $paren--; }
        elseif ($name === ';' || ($name === ',' && $paren === 0)) return $i - $start;
    }
    return $n - $start;
}

function unquote(string $literal): string
{
    $q = $literal[0];
    $body = substr($literal, 1, -1);
    return $q === "'" ? str_replace(["\\'", '\\\\'], ["'", '\\'], $body) : stripcslashes($body);
}

/** Evaluate a path expression of literals, known constants, __DIR__ and '.'; null when computed. */
function evaluate(array $expr, string $file, array $constants, array $seen = []): ?string
{
    $out = '';
    $n = count($expr);
    for ($i = 0; $i < $n; $i++) {
        [$name, $text] = $expr[$i];
        if ($name === '.' || $name === '(' || $name === ')') continue;
        if ($name === 'T_CONSTANT_ENCAPSED_STRING') { $out .= unquote($text); continue; }
        if ($name === 'T_DIR') { $out .= ROOT_MARK . dirname($file); continue; }
        if ($name === 'T_STRING' && strtolower($text) === 'dirname' && ($expr[$i + 1][0] ?? '') === '(' && ($expr[$i + 2][0] ?? '') === 'T_FILE' && ($expr[$i + 3][0] ?? '') === ')') {
            $out .= ROOT_MARK . dirname($file); $i += 3; continue;
        }
        // __DIR__ inside a constant refers to the file that declares it, not to the including file.
        if ($name === 'T_STRING' && isset($constants[$text]) && !isset($seen[$text])) {
            $value = evaluate($constants[$text]['expr'], $constants[$text]['file'], $constants, $seen + [$text => true]);
            if ($value === null) return null;
            $out .= $value; continue;
        }
        // An undeclared path constant (defined in an uncaptured config file): keep an
        // unknown-prefix marker so only the literal tail can be matched.
        if ($name === 'T_STRING' && preg_match('/^[A-Z][A-Z0-9_]*$/', $text)) { $out .= "\0"; continue; }
        return null;
    }
    return $out;
}

function normalizePath(string $path): string
{
    $parts = [];
    foreach (explode('/', str_replace('\\', '/', $path)) as $part) {
        if ($part === '' || $part === '.') continue;
        if ($part === '..') { array_pop($parts); continue; }
        $parts[] = $part;
    }
    return implode('/', $parts);
}

/** Map an evaluated include path to a captured file: exact relative, then a unique path-suffix match. */
function resolveInclude(string $path, string $from, array $known, array $suffixIndex): array
{
    if (str_starts_with($path, ROOT_MARK) && !str_contains($path, "\0")) {
        $exact = normalizePath(str_replace(ROOT_MARK, '/', $path));
        if (isset($known[$exact])) return [$exact, 'resolved'];
    }
    $path = str_replace(ROOT_MARK, '/', $path);
    if (str_contains($path, "\0")) {
        $tail = normalizePath(substr(strrchr($path, "\0"), 1));
        return $tail !== '' && count($suffixIndex[$tail] ?? []) === 1 ? [$suffixIndex[$tail][0], 'resolved'] : [null, 'unknown'];
    }
    $absolute = $path !== '' && ($path[0] === '/' || preg_match('~^[A-Za-z]:[\\\\/]~', $path));
    if (!$absolute) {
        foreach ([dirname($from) === '.' ? $path : dirname($from) . '/' . $path, $path] as $candidate) {
            $candidate = normalizePath($candidate);
            if (isset($known[$candidate])) return [$candidate, 'resolved'];
        }
    }
    $normalized = normalizePath($path);
    $parts = explode('/', $normalized);
    for ($k = 0; $k < count($parts); $k++) {
        $suffix = implode('/', array_slice($parts, $k));
        if (isset($suffixIndex[$suffix]) && count($suffixIndex[$suffix]) === 1) return [$suffixIndex[$suffix][0], 'resolved'];
    }
    return [null, $absolute ? 'outside' : 'unknown'];
}

/** Second pass over one file: dependencies and function measurements. */
function analyze(string $file, array $tokens, array $ctx, array &$imports, array &$functions, array &$unresolved): void
{
    $namespace = '';
    $uses = [];
    $stack = [];          // brace kinds: class | function | control | other
    $pending = null;
    $fnStack = [];        // open measured functions: index into $functions + body depth
    $classStack = [];
    $pendingClassName = null;
    $refs = [];           // to => [line, names, lazy]
    $paren = 0;
    $n = count($tokens);
    // Closures by reference: an arrow fn would capture the empty stack by value.
    $inFunction = function () use (&$stack) { return in_array('function', $stack, true); };
    $inControl = function () use (&$stack) { return in_array('control', $stack, true); };
    $addRef = function (string $to, string $name, int $line, bool $nameOnly = false) use (&$refs, $file, $inFunction) {
        if ($to === $file) return;
        $lazy = $inFunction();
        $key = $to . ($lazy ? '#lazy' : '') . ($nameOnly ? '#name' : '');
        if (!isset($refs[$key])) $refs[$key] = ['to' => $to, 'line' => $line, 'names' => [], 'lazy' => $lazy, 'typeOnly' => $nameOnly];
        $refs[$key]['names'][$name] = true;
    };
    for ($i = 0; $i < $n; $i++) {
        [$name, $text, $line] = $tokens[$i];
        $prev = $tokens[$i - 1][0] ?? '';
        if ($name === 'T_NAMESPACE' && isset($tokens[$i + 1]) && isName($tokens[$i + 1])) {
            $namespace = ltrim($tokens[$i + 1][1], '\\');
            $uses = [];
        } elseif ($name === 'T_USE' && !$stack && ($tokens[$i + 1][0] ?? '') !== '(') {
            // use A\B [as C], D; and grouped use A\{B, C as D}; (class imports only)
            $j = $i + 1;
            if (in_array($tokens[$j][0] ?? '', ['T_FUNCTION', 'T_CONST'], true)) continue;
            $prefix = '';
            while ($j < $n && $tokens[$j][0] !== ';') {
                if (isName($tokens[$j])) {
                    $full = ltrim($prefix . $tokens[$j][1], '\\');
                    if (($tokens[$j + 1][0] ?? '') === 'T_NS_SEPARATOR' && ($tokens[$j + 2][0] ?? '') === '{') { $prefix = $full . '\\'; $j += 3; continue; }
                    $aliased = ($tokens[$j + 1][0] ?? '') === 'T_AS';
                    $alias = $aliased ? $tokens[$j + 2][1] : substr(strrchr('\\' . $full, '\\'), 1);
                    $uses[strtolower($alias)] = $full;
                    if ($aliased) $j += 2; // the alias itself is not another import
                }
                if ($tokens[$j][0] === '}') $prefix = '';
                $j++;
            }
        } elseif (in_array($name, INCLUDE_TOKENS, true)) {
            $len = expressionLength($tokens, $i + 1);
            $expr = array_slice($tokens, $i + 1, $len);
            if ($expr && end($expr)[0] === ')' && substr_count(implode('', array_column($expr, 1)), ')') > substr_count(implode('', array_column($expr, 1)), '(')) array_pop($expr);
            $specifier = trim(implode(' ', array_column($expr, 1))) ?: '<computed>';
            $path = evaluate($expr, $file, $ctx['constants']);
            $edge = ['from' => $file, 'specifier' => $specifier, 'kind' => 'require', 'line' => $line, 'resolved' => false];
            if ($path === null) { $edge['specifier'] = '<computed>'; $unresolved['opaque']++; }
            else {
                [$to, $status] = resolveInclude($path, $file, $ctx['known'], $ctx['suffixIndex']);
                if ($to !== null) { $edge['resolved'] = true; $edge['to'] = $to; }
                else $unresolved[$status]++;
            }
            if ($inFunction()) $edge['lazy'] = true;
            elseif ($inControl() || $pending === 'control') $edge['conditional'] = true; // braceless: if ($x) require ...;
            if (!isset($edge['to']) || $edge['to'] !== $file) $imports[] = $edge;
        } elseif (in_array($name, CLASS_TOKENS, true) && $prev !== 'T_DOUBLE_COLON' && $prev !== 'T_NEW' && ($tokens[$i + 1][0] ?? '') === 'T_STRING') {
            $pending = 'class';
            $pendingClassName = $tokens[$i + 1][1];
        } elseif ($name === 'T_FUNCTION' || $name === 'T_FN') {
            if ($name === 'T_FUNCTION') {
                $j = $i + 1;
                if (($tokens[$j][0] ?? '') === '&') $j++;
                $named = ($tokens[$j][0] ?? '') === 'T_STRING';
                // A declaration without a body (abstract or interface method) ends at ';' before any '{'.
                $k = $j; $paren = 0;
                while ($k < $n && !($paren === 0 && in_array($tokens[$k][0], ['{', ';'], true))) {
                    if ($tokens[$k][0] === '(') $paren++; elseif ($tokens[$k][0] === ')') $paren--;
                    $k++;
                }
                if (($tokens[$k][0] ?? '') === '{') {
                    $owner = $classStack ? end($classStack) : null;
                    $short = $named ? $tokens[$j][1] : '{closure}';
                    $qual = ($owner !== null && $named ? $owner . '::' : '') . $short;
                    if (!$named && $fnStack) $qual = $functions[end($fnStack)['index']]['qualname'] . '::{closure}';
                    $functions[] = ['file' => $file, 'name' => $short, 'qualname' => $named ? $qual : $qual . '@' . $line,
                        'syntaxKind' => !$named ? 'PhpClosure' : ($owner !== null ? 'PhpMethod' : 'PhpFunction'),
                        'line' => $line, 'endLine' => $line, 'complexity' => 1, 'nesting' => 0, 'deepestLine' => $line];
                    $pending = ['function', count($functions) - 1];
                }
            }
        } elseif (in_array($name, CONTROL_TOKENS, true)) {
            if (!($name === 'T_IF' && $prev === 'T_ELSE')) $pending = 'control';
        } elseif ($name === 'T_CURLY_OPEN' || $name === 'T_DOLLAR_OPEN_CURLY_BRACES') {
            $stack[] = 'other'; // string interpolation: never consumes a pending block
        } elseif ($name === '{') {
            if (is_array($pending)) {
                $stack[] = 'function';
                $fnStack[] = ['index' => $pending[1], 'depth' => count($stack)];
            } elseif ($pending === 'class') {
                $stack[] = 'class';
                $classStack[] = trim($pendingClassName ?? '', '\\');
            } else {
                $kind = $pending === 'control' ? 'control' : 'other';
                $stack[] = $kind;
                if ($kind === 'control' && $fnStack) {
                    $top = end($fnStack);
                    $level = count(array_filter(array_slice($stack, $top['depth']), fn($k) => $k === 'control'));
                    if ($level > $functions[$top['index']]['nesting']) { $functions[$top['index']]['nesting'] = $level; $functions[$top['index']]['deepestLine'] = $line; }
                }
            }
            $pending = null;
        } elseif ($name === '}') {
            $kind = array_pop($stack);
            if ($kind === 'function') { $top = array_pop($fnStack); $functions[$top['index']]['endLine'] = $line; }
            elseif ($kind === 'class') array_pop($classStack);
        } elseif ($name === ';' && $paren === 0 && $pending === 'control') {
            $pending = null; // braceless control statement: no block was opened
        }
        if ($name === '(') $paren++;
        elseif ($name === ')') $paren--;

        // Complexity belongs to the innermost measured function.
        if ($fnStack) {
            $index = end($fnStack)['index'];
            if (in_array($name, BRANCH_TOKENS, true) || ($name === '?' && !in_array($prev, TERNARY_TYPE_BEFORE, true))) $functions[$index]['complexity']++;
        }

        // Class references: new X, X::, extends X, implements X, Y, instanceof X.
        if (isName($tokens[$i]) && !in_array(strtolower($text), SKIP_CLASS_NAMES, true)) {
            $next = $tokens[$i + 1][0] ?? '';
            $classRef = in_array($prev, ['T_NEW', 'T_EXTENDS', 'T_IMPLEMENTS', 'T_INSTANCEOF'], true) || $next === 'T_DOUBLE_COLON'
                || ($prev === ',' && implementsList($tokens, $i));
            if ($classRef) {
                $fq = strtolower(qualify($text, $namespace, $uses));
                // X::class is a class-name string: it never loads X (TOKEN_PARSE yields T_STRING for "class").
                $nameOnly = $next === 'T_DOUBLE_COLON' && strtolower($tokens[$i + 2][1] ?? '') === 'class';
                if (isset($ctx['classes'][$fq])) $addRef($ctx['classes'][$fq], ltrim($text, '\\'), $line, $nameOnly);
            } elseif ($next === '(' && !in_array($prev, NOT_A_CALL_BEFORE, true)) {
                // Global function call: namespaced name first, then PHP's global fallback.
                $fq = strtolower(qualify($text, $namespace, []));
                $target = $ctx['functions'][$fq] ?? ($text[0] !== '\\' && !str_contains($text, '\\') ? ($ctx['functions'][strtolower($text)] ?? null) : null);
                if ($target !== null) $addRef($target, ltrim($text, '\\') . '()', $line);
            }
        }
    }
    foreach ($refs as $ref) {
        $names = array_keys($ref['names']);
        sort($names);
        $edge = ['from' => $file, 'to' => $ref['to'], 'specifier' => $ref['to'], 'kind' => 'static', 'line' => $ref['line'], 'resolved' => true, 'names' => $names];
        if ($ref['lazy']) $edge['lazy'] = true;
        if ($ref['typeOnly']) $edge['typeOnly'] = true;
        $imports[] = $edge;
    }
}

/** True when the comma-separated name at $i belongs to an implements list. */
function implementsList(array $tokens, int $i): bool
{
    for ($j = $i - 1; $j >= 0; $j--) {
        $name = $tokens[$j][0];
        if ($name === 'T_IMPLEMENTS') return true;
        if ($name !== ',' && !isName($tokens[$j])) return false;
    }
    return false;
}

$input = json_decode(stream_get_contents(STDIN), true, 512, JSON_THROW_ON_ERROR);
$sources = $input['files'];
$parsed = [];
$parseErrors = [];
foreach ($sources as $file => $text) {
    try {
        $parsed[$file] = significant($text);
    } catch (\Throwable $e) {
        $parseErrors[] = ['path' => $file, 'message' => get_class($e) . ': ' . $e->getMessage() . ' (line ' . $e->getLine() . ')'];
    }
}
$classes = $functionsIndex = $constants = [];
// Configuration files (e.g. a versioned template of an unversioned config) only supply constants.
foreach ($input['constantFiles'] ?? [] as $file => $text) {
    try { declarations($file, significant($text), $classes, $functionsIndex, $constants, false); }
    catch (\Throwable $e) { $parseErrors[] = ['path' => $file, 'message' => 'constant file: ' . $e->getMessage()]; }
}
foreach ($parsed as $file => $tokens) declarations($file, $tokens, $classes, $functionsIndex, $constants);
$known = array_fill_keys(array_keys($sources), true);
$suffixIndex = [];
foreach (array_keys($sources) as $file) {
    $parts = explode('/', $file);
    for ($k = 0; $k < count($parts); $k++) $suffixIndex[implode('/', array_slice($parts, $k))][] = $file;
}
$ctx = ['classes' => $classes, 'functions' => $functionsIndex, 'constants' => $constants, 'known' => $known, 'suffixIndex' => $suffixIndex];
$imports = $functions = [];
$unresolved = ['external' => 0, 'outside' => 0, 'unknown' => 0, 'opaque' => 0];
foreach ($parsed as $file => $tokens) analyze($file, $tokens, $ctx, $imports, $functions, $unresolved);
echo json_encode([
    'version' => PHP_VERSION,
    'imports' => $imports,
    'functions' => $functions,
    'unresolved' => $unresolved,
    'parse_errors' => $parseErrors,
    'declared' => ['classes' => count($classes), 'functions' => count($functionsIndex), 'constants' => count($constants)],
], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE | JSON_THROW_ON_ERROR);
