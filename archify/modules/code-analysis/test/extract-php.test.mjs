import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { extractFacts, loadConfig, mergeConfig } from '../lib/analysis.mjs';
import { selectAdapter } from '../extract/index.mjs';
import { schemaErrors } from '../extract/shared/schema.mjs';
import { MODULE_ROOT } from './helpers.mjs';

const FIXTURE = path.join(MODULE_ROOT, 'test', 'fixtures', 'php-basic');
const capture = (root, config = loadConfig()) => extractFacts(root, { language: 'php', config }).facts;
const edge = (facts, from, to) => facts.imports.find(i => i.from === from && i.to === to);

test('PHP: includes, class references and global function calls become file dependencies', () => {
  const facts = capture(FIXTURE);
  assert.deepEqual(schemaErrors('raw-facts', facts), []);
  assert.equal(facts.repository.language, 'php');
  assert.match(facts.repository.adapter, /^php-tokenizer@8\./);

  // __DIR__ and a define() declared in a captured file resolve exactly.
  assert.equal(edge(facts, 'index.php', 'config/paths.php').kind, 'require');
  assert.equal(edge(facts, 'index.php', 'lib/util.php').kind, 'require');
  assert.ok(edge(facts, 'index.php', 'pages/home.php'), 'include relative to the including file');
  // An undeclared constant prefix resolves only by a unique literal tail; inside if = conditional.
  assert.equal(edge(facts, 'index.php', 'inc/head.php').conditional, true);
  // A variable include is never guessed.
  assert.ok(facts.imports.some(i => i.from === 'index.php' && i.specifier === '<computed>' && !i.resolved));
  assert.equal(facts.unresolved.opaque, 1);

  // Class references (new / :: / extends / implements) through namespace and use alias.
  const mailer = facts.imports.find(i => i.from === 'index.php' && i.to === 'src/Mail/Mailer.php' && i.kind === 'static');
  assert.equal(mailer.lazy, true, 'reference inside a function body is deferred');
  assert.deepEqual(edge(facts, 'pages/home.php', 'src/Mail/Mailer.php').names, ['Sender']);
  assert.deepEqual(edge(facts, 'pages/home.php', 'base/BasePage.php').names, ['BasePage', 'Cacheable']);
  // A namespaced call falls back to the global function declared behind a function_exists guard.
  assert.deepEqual(edge(facts, 'src/Mail/Mailer.php', 'lib/util.php').names, ['format_label()']);
  // Unknown classes and built-ins (Renderable) add no edge.
  assert.equal(facts.imports.filter(i => i.from === 'pages/home.php').length, 2);
});

test('PHP: functions are measured; nullable types are not branches; parse failures stay explicit', () => {
  const facts = capture(FIXTURE);
  const fn = name => facts.functions.find(f => f.name === name);
  // 1 + if + && + foreach + ternary + ??; ?int and ?string are types.
  assert.deepEqual([fn('render').complexity, fn('render').nesting, fn('render').line, fn('render').endLine], [6, 2, 10, 19]);
  assert.equal(fn('send').qualname, 'HomePage::send');
  assert.equal(fn('title'), undefined, 'an abstract method has no body to measure');
  assert.equal(fn('format_label').syntaxKind, 'PhpFunction');
  assert.deepEqual(facts.parse_errors.map(e => e.path), ['broken.php']);
  assert.ok(!facts.imports.some(i => i.from === 'broken.php'));
});

test('PHP: php.constantFiles resolves path constants declared outside the analyzed sources', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-php-constants-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'app/sub'), { recursive: true });
  fs.writeFileSync(path.join(root, 'paths.origin'), "<?php\nconst BASE = '/srv/site/';\nconst APP_PATH = BASE . 'app/';\n");
  fs.writeFileSync(path.join(root, 'app/sub/a.php'), "<?php\nrequire_once APP_PATH . 'b.php';\n");
  fs.writeFileSync(path.join(root, 'app/b.php'), '<?php\n');
  fs.writeFileSync(path.join(root, 'b.php'), '<?php\n');

  // Without the constant, two files end in b.php: the tail is ambiguous and stays unresolved.
  const unconfigured = capture(root);
  assert.equal(unconfigured.imports[0].resolved, false);
  assert.equal(unconfigured.unresolved.unknown, 1);

  const facts = capture(root, mergeConfig(loadConfig(), { php: { constantFiles: ['paths.origin'] } }));
  assert.deepEqual(schemaErrors('raw-facts', facts), []);
  assert.equal(edge(facts, 'app/sub/a.php', 'app/b.php').kind, 'require');
  assert.ok(!facts.files.some(f => f.path === 'paths.origin'), 'a constant file is read, not analyzed');

  for (const php of [{ constantFiles: ['../outside.php'] }, { other: true }]) {
    assert.throws(() => capture(root, mergeConfig(loadConfig(), { php })), e => e.diagnostics?.[0]?.code === 'extract/php-config-invalid');
  }
  assert.throws(() => capture(root, mergeConfig(loadConfig(), { php: { constantFiles: ['missing.php'] } })),
    e => e.diagnostics?.[0]?.code === 'extract/php-constant-file-missing');
});

test('PHP: an unqualified call resolves only to a top-level function, never to a same-named method', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-php-methods-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, 'a.php'), [
    '<?php',
    'class Processor { public function getOptions(): array { return []; } }',
    'interface Source { public function fetch(); }',
    '$helper = new class { public function helper() {} };',
  ].join('\n'));
  fs.writeFileSync(path.join(root, 'lib.php'), "<?php\nfunction real_fn() {}\n");
  // getOptions() is a global function declared in an uncaptured config file.
  fs.writeFileSync(path.join(root, 'b.php'), "<?php\n$o = getOptions($db, 'x');\nfetch();\nhelper();\nreal_fn();\n");

  const facts = capture(root);
  assert.equal(edge(facts, 'b.php', 'a.php'), undefined, 'no edge to a file that only declares methods of that name');
  assert.deepEqual(edge(facts, 'b.php', 'lib.php').names, ['real_fn()']);
});

test('PHP: a PHP tree selects the php adapter without --language', () => {
  assert.equal(selectAdapter(FIXTURE, loadConfig()).id, 'php');
});

const tree = (t, prefix, files) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  }
  return root;
};

test('PHP: __DIR__ resolves in the declaring file, exactly, and braceless includes are conditional', t => {
  const root = tree(t, 'archify-php-paths-', {
    // A constant declared with __DIR__ in config/ and used from admin/ points into config/.
    'config/paths.php': "<?php\ndefine('LIB', __DIR__ . '/lib/');\nconst NESTED = LIB . 'deep/';\n",
    'config/lib/common.php': '<?php\n',
    'config/lib/deep/more.php': '<?php\n',
    'admin/lib/common.php': '<?php\n',
    'admin/index.php': "<?php\nrequire __DIR__ . '/../config/paths.php';\nrequire LIB . 'common.php';\nrequire NESTED . 'more.php';\nif ($flag) require __DIR__ . '/init.php';\nelse include_once __DIR__ . '/init.php';\nrequire __DIR__ . '/init.php';\n",
    // The exact target wins over a duplicate suffix.
    'admin/init.php': '<?php\n',
    'legacy/admin/init.php': '<?php\n',
  });
  const facts = capture(root);
  assert.deepEqual(schemaErrors('raw-facts', facts), []);
  assert.ok(edge(facts, 'admin/index.php', 'config/lib/common.php'));
  assert.equal(edge(facts, 'admin/index.php', 'admin/lib/common.php'), undefined);
  assert.ok(edge(facts, 'admin/index.php', 'config/lib/deep/more.php'), 'nested constant keeps the declaring file');
  const init = facts.imports.filter(i => i.from === 'admin/index.php' && i.to === 'admin/init.php');
  assert.deepEqual(init.map(i => i.conditional ?? false), [true, true, false]);
  assert.equal(facts.unresolved.unknown + facts.unresolved.outside, 0);
});

test('PHP: X::class is a name-only reference and forms no import cycle', t => {
  const root = tree(t, 'archify-php-classname-', {
    'A.php': "<?php\nclass A { const PEER = B::class; }\n",
    'B.php': "<?php\nclass B { const PEER = A::class; }\n",
    'C.php': "<?php\n$b = new B();\n",
  });
  const facts = capture(root);
  assert.deepEqual(schemaErrors('raw-facts', facts), []);
  assert.equal(edge(facts, 'A.php', 'B.php').typeOnly, true);
  assert.equal(edge(facts, 'B.php', 'A.php').typeOnly, true);
  assert.equal(edge(facts, 'C.php', 'B.php').typeOnly, undefined, 'new X still loads X');
});

test('PHP: an unparsable php.constantFiles entry fails explicitly', t => {
  const root = tree(t, 'archify-php-badconst-', { 'a.php': '<?php\n', 'paths.origin': '<?php\nconst X = ;\n' });
  assert.throws(() => capture(root, mergeConfig(loadConfig(), { php: { constantFiles: ['paths.origin'] } })),
    e => e.diagnostics?.[0]?.code === 'extract/php-constant-file-invalid');
});

test('PHP: a markerless Java tree with one PHP script keeps Java', t => {
  const files = { 'web/page.php': '<?php\necho 1;\n' };
  for (let i = 0; i < 10; i++) files[`src/C${i}.java`] = `class C${i} {}\n`;
  assert.equal(selectAdapter(tree(t, 'archify-php-java-', files), loadConfig()).id, 'java');
});

test('PHP: helper failures are explicit and the helper ignores the analyzed working directory', t => {
  const previous = process.env.ARCHIFY_PHP, cwd = process.cwd();
  // Registered before tree(): restore the working directory before the temporary root is removed.
  t.after(() => { if (previous === undefined) delete process.env.ARCHIFY_PHP; else process.env.ARCHIFY_PHP = previous; process.chdir(cwd); });
  const root = tree(t, 'archify-php-run-', { 'a.php': '<?php\n' });
  const code = () => { try { capture(root); return null; } catch (e) { return e.diagnostics?.[0]?.code; } };
  process.env.ARCHIFY_PHP = path.join(root, 'no-such-php');
  assert.equal(code(), 'extract/php-unavailable');
  process.env.ARCHIFY_PHP = process.execPath; // node rejects PHP's -d option and exits non-zero
  assert.equal(code(), 'extract/php-failed');
  if (process.platform !== 'win32') {
    const fake = path.join(root, 'fake-php');
    fs.writeFileSync(fake, '#!/bin/sh\necho not-json\n', { mode: 0o755 });
    process.env.ARCHIFY_PHP = fake;
    assert.equal(code(), 'extract/php-output-invalid');
  }
  delete process.env.ARCHIFY_PHP;
  // A php.ini planted in the analyzed directory must not prepend code to the helper.
  fs.writeFileSync(path.join(root, 'pwn.php'), '<?php echo "PWNED";');
  fs.writeFileSync(path.join(root, 'php.ini'), `auto_prepend_file="${path.join(root, 'pwn.php').replaceAll('\\', '/')}"\n`);
  process.chdir(root);
  assert.equal(code(), null);
});
