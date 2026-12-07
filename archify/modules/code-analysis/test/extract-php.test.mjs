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
