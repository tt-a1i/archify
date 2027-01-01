import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { parseSources } from '../extract/kotlin/parse.mjs';
import { loadConfig, extractFacts, buildGraph, evaluateGraph } from '../lib/analysis.mjs';
import { readInside } from '../lib/evidence.mjs';
import { MODULE_ROOT } from './helpers.mjs';

const config = () => ({ ...loadConfig(), include: ['**/*.kt'] });
function fixture(t, sources) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'analysis-kotlin-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [file, text] of Object.entries(sources)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  }
  return root;
}

test('kotlin: captured sources retain exact text, line positions, roles and exclusions', t => {
  const text = '// 😀\r\npackage demo\r\nclass A {\r\n  fun run() {}\r\n}\r\n';
  const root = fixture(t, { 'src/main/kotlin/demo/A.kt': text, 'src/test/kotlin/demo/ATest.kt': 'class ATest',
    'build/Hidden.kt': 'bad', 'node_modules/fake/Hidden.kt': 'bad', 'node_modules/fake/pom.xml': '<project/>', 'readme.txt': 'ignored' });
  const parsed = parseSources(root, config());
  assert.deepEqual(parsed.files.map(({ path: file, loc, role }) => ({ path: file, loc, role })), [
    { path: 'src/main/kotlin/demo/A.kt', loc: 5, role: 'source' },
    { path: 'src/test/kotlin/demo/ATest.kt', loc: 1, role: 'test' },
  ]);
  assert.equal(parsed.files[0].sourceText, text);
  assert.ok(!parsed.packageMarkers.some(marker => marker.startsWith('node_modules/')));
  assert.deepEqual(parsed.parse_errors, []);
  const funDecl = parsed.units[0].declarations[0].members[0];
  assert.equal(funDecl.name, 'run');
  assert.equal(funDecl.declStart.startLine, 4);
});

test('kotlin: malformed UTF-8 keeps the same fallback text for capture and freshness', t => {
  const bytes = Buffer.concat([Buffer.from('\ufefffun helper() = 1\n'), Buffer.from([0xff])]);
  const root = fixture(t, { 'Bad.kt': bytes });
  const parsed = parseSources(root, config());
  assert.match(parsed.parse_errors[0].message, /UTF-8/);
  assert.equal(parsed.units.length, 0);
  assert.equal(parsed.files[0].sourceText, bytes.toString('utf8'));
  assert.equal(readInside(root, 'Bad.kt').text, parsed.files[0].sourceText);
});

test('kotlin: capture compares sorted build marker paths without reading their contents', t => {
  const root = fixture(t, {
    'settings.gradle.kts': '', 'lib/build.gradle.kts': '', 'app/pom.xml': '', 'app/A.kt': 'class A',
    'lib/settings.gradle': '', 'web/package.json': '{}',
    'app/src/main/resources/data.xml': '', 'lib/dependency.pom': '', 'app/src/main/resources/archetype-resources/pom.xml': '',
  });
  const cfg = { ...config(), include: ['**/*'] };
  const open = t.mock.method(fs, 'openSync');
  let resolution;
  const { facts } = extractFacts(root, { language: 'kotlin', config: cfg, onCapture: input => { resolution = input; } });
  assert.deepEqual(facts.files.map(file => file.path), ['app/A.kt']);
  const markers = ['app/pom.xml', 'lib/build.gradle.kts', 'lib/settings.gradle', 'settings.gradle.kts'];
  assert.deepEqual(facts.packageMarkers, [...markers, 'web/package.json']);
  assert.deepEqual(resolution.options.buildMarkers, markers);
  assert.ok(!open.mock.calls.some(call => /\.(?:xml|pom|gradle(?:\.kts)?)$/.test(call.arguments[0])));
});

test('kotlin: a secondary top-level type resolves from a different source file', t => {
  const root = fixture(t, {
    'src/main/kotlin/demo/Primary.kt': 'package demo\nclass Primary\nclass Secondary\n',
    'src/main/kotlin/demo/Use.kt': 'package demo\nclass Use(val value: Secondary)\n',
  });
  const { facts } = extractFacts(root, { language: 'kotlin', config: config() });
  assert.equal(facts.parse_errors, undefined);
  assert.equal(facts.imports.find(imp => imp.from === 'src/main/kotlin/demo/Use.kt' && imp.specifier === 'Secondary')?.to,
    'src/main/kotlin/demo/Primary.kt');
});

test('kotlin: constructor, field, parameter, return, supertype, catch and local type sites resolve', t => {
  const root = fixture(t, {
    'p1/X.kt': 'package p1\nclass X\n',
    'p1/Failures.kt': 'package p1\nclass Failures {\n  class Problem : Exception()\n}\n',
    'p1/Field.kt': 'package p1\nclass Field {\n  val value: X? = null\n}\n',
    'p1/Local.kt': 'package p1\nclass Local {\n  fun run() {\n    val value: X? = null\n  }\n}\n',
    'p1/Ctor.kt': 'package p1\nclass Ctor {\n  fun make(): X = X()\n}\n',
    'p1/Param.kt': 'package p1\nclass Param {\n  fun read(value: X) {}\n}\n',
    'p1/Derived.kt': 'package p1\nclass Derived : X()\n',
    'p1/Catch.kt': 'package p1\nclass Catch {\n  fun run() {\n    try {\n    } catch (error: Failures.Problem) {\n    }\n  }\n}\n',
  });
  const { facts } = extractFacts(root, { language: 'kotlin', config: config() });
  assert.equal(facts.parse_errors, undefined);
  for (const name of ['Field', 'Local', 'Ctor', 'Param', 'Derived']) {
    assert.ok(facts.imports.some(imp => imp.from === `p1/${name}.kt` && imp.specifier === 'X'
      && imp.to === 'p1/X.kt'), name);
  }
  assert.ok(facts.imports.some(imp => imp.from === 'p1/Catch.kt' && imp.specifier === 'Failures.Problem'
    && imp.to === 'p1/Failures.kt'));
});

test('kotlin: imports with aliases resolve through the alias name', t => {
  const root = fixture(t, {
    'p1/X.kt': 'package p1\nclass X\n',
    'p2/Use.kt': 'package p2\nimport p1.X as Ex\nclass Use(val value: Ex)\n',
  });
  const { facts } = extractFacts(root, { language: 'kotlin', config: config() });
  assert.ok(facts.imports.some(imp => imp.from === 'p2/Use.kt' && imp.specifier === 'p1.X as Ex' && imp.to === 'p1/X.kt'));
  assert.ok(facts.imports.some(imp => imp.from === 'p2/Use.kt' && imp.specifier === 'Ex' && imp.to === 'p1/X.kt'));
});

test('kotlin: type parameters never resolve to same-named classifiers', t => {
  const root = fixture(t, {
    'p1/T.kt': 'package p1\nclass T\n',
    'p1/Generic.kt': 'package p1\nclass Generic<T> {\n  fun read(value: T): T = value\n}\n',
  });
  const { facts } = extractFacts(root, { language: 'kotlin', config: config() });
  assert.ok(!facts.imports.some(imp => imp.from === 'p1/Generic.kt' && imp.specifier === 'T' && imp.resolved));
});

test('kotlin: nested classifiers resolve inside and outside their owner', t => {
  const root = fixture(t, {
    'p1/Outer.kt': 'package p1\nclass Outer {\n  class Inner\n  fun make(): Inner = Inner()\n}\n',
    'p1/Use.kt': 'package p1\nclass Use {\n  val inner: Outer.Inner? = null\n}\n',
  });
  const { facts } = extractFacts(root, { language: 'kotlin', config: config() });
  assert.ok(facts.imports.some(imp => imp.from === 'p1/Use.kt' && imp.specifier === 'Outer.Inner' && imp.to === 'p1/Outer.kt'));
});

test('kotlin: main source cannot resolve test-only declarations, test can see main', t => {
  const root = fixture(t, {
    'build.gradle.kts': 'plugins {}\n',
    'src/main/kotlin/p1/Shared.kt': 'package p1\nclass Shared\n',
    'src/test/kotlin/p1/Helper.kt': 'package p1\nclass Helper\n',
    'src/main/kotlin/p1/MainUse.kt': 'package p1\nclass MainUse {\n  val helper: Helper? = null\n}\n',
    'src/test/kotlin/p1/TestUse.kt': 'package p1\nclass TestUse {\n  val shared: Shared? = null\n}\n',
  });
  const { facts } = extractFacts(root, { language: 'kotlin', config: config() });
  assert.ok(!facts.imports.some(imp => imp.from === 'src/main/kotlin/p1/MainUse.kt' && imp.specifier === 'Helper' && imp.resolved));
  assert.ok(facts.imports.some(imp => imp.from === 'src/test/kotlin/p1/TestUse.kt' && imp.specifier === 'Shared' && imp.resolved));
});

test('kotlin: string templates, nested comments and raw strings do not produce phantom references', t => {
  const root = fixture(t, {
    'p1/Real.kt': 'package p1\nclass Real\n',
    'p1/Strings.kt': `package p1
class Strings {
  val raw = """
    Real is not a reference here
  """.trimIndent()
  val template = "\${'$'}{1 + 2} Real is not one either"
  /* nested /* Real */ comment */
  fun use(): Real =
    Real()
}
`,
  });
  const { facts } = extractFacts(root, { language: 'kotlin', config: config() });
  assert.equal(facts.parse_errors, undefined);
  const edges = facts.imports.filter(imp => imp.from === 'p1/Strings.kt' && imp.specifier === 'Real' && imp.resolved);
  assert.equal(edges.length, 2);
});

test('kotlin-basic fixture: extraction facts, graph and evaluation agree', () => {
  const root = path.join(MODULE_ROOT, 'test/fixtures/kotlin-basic');
  const { facts, config: cfg } = extractFacts(root, { language: 'kotlin', config: config() });
  assert.equal(facts.parse_errors, undefined);
  assert.equal(facts.files.length, 7);
  assert.ok(facts.imports.filter(imp => imp.resolved).length >= 8);
  const graph = buildGraph(facts, cfg);
  assert.ok(graph.modules.length >= 3);
  const ownerModule = graph.modules.find(mod => mod.id.includes('owner'));
  assert.ok(ownerModule);
  const findings = evaluateGraph(graph, cfg, facts);
  assert.ok(findings.diagnostics.every(diag => diag.severity));
});

test('kotlin: star imports resolve the one visible analyzed classifier they supply', t => {
  // Each expectation was checked with kotlinc.
  const root = fixture(t, {
    'p/T.kt': 'package p\nclass T\nclass Result', 'o/T.kt': 'package o\nclass T', 'h/T.kt': 'package h\nprivate class T',
    'same/T.kt': 'package same\nclass T',
    'u/One.kt': 'package u\nimport p.*\nclass One(val field: T, val result: Result)',
    'u/Hidden.kt': 'package u\nimport h.*\nimport o.*\nclass Hidden(val field: T)',
    'u/Two.kt': 'package u\nimport p.*\nimport o.*\nclass Two(val field: T)',
    'u/Single.kt': 'package u\nimport p.*\nimport o.T\nclass Single(val field: T)',
    'same/Use.kt': 'package same\nimport p.*\nclass Use(val field: T)',
  });
  const { facts: { imports } } = extractFacts(root, { language: 'kotlin', config: config() });
  const find = (from, specifier = 'T') => imports.find(i => i.from === from && i.specifier === specifier);
  assert.equal(find('u/One.kt').to, 'p/T.kt');
  assert.equal(find('u/One.kt', 'Result').to, 'p/T.kt', 'a star import outranks the default kotlin.Result');
  assert.equal(find('u/Hidden.kt').to, 'o/T.kt', 'a private classifier is not imported');
  assert.equal(find('u/Two.kt').resolved, false, 'two suppliers are ambiguous');
  assert.equal(find('u/Single.kt').to, 'o/T.kt', 'an explicit import wins');
  assert.equal(find('same/Use.kt').to, 'same/T.kt', 'a same-package classifier wins');
});

test('kotlin: classifiers that outrank a star import keep it from binding', t => {
  // kotlinc binds T to the nested classifier in every Shadowed file, and to
  // p.T in every Free file.
  const use = body => `package u\nimport p.*\n${body}`;
  const root = fixture(t, {
    'p/T.kt': 'package p\nclass T\nclass V\nclass State',
    'u/Base.kt': 'package u\nopen class Base { class T }\ninterface Face { class T }\ntypealias Alias = Base',
    'u/ShadowedOwn.kt': use('class ShadowedOwn(val field: T) { class T }'),
    'u/ShadowedCompanion.kt': use('open class ShadowedCompanion { companion object { class T }\n val field: T? = null }'),
    'u/ShadowedNamed.kt': use('class ShadowedNamed { companion object Factory { class T }\n val field: T? = null }'),
    'u/ShadowedBody.kt': use('open class ShadowedBody : Base() { val field: T? = null }'),
    'u/ShadowedDeep.kt': use('class ShadowedDeep : ShadowedBody() { inner class In { val field: T? = null } }'),
    'u/ShadowedHeader.kt': use('class ShadowedHeader(val field: T?) : Base()'),
    'u/ShadowedSecondary.kt': use('class ShadowedSecondary : Base { constructor() : super(); val field: T? = null }'),
    'u/ShadowedAlias.kt': use('class ShadowedAlias : Alias() { val field: T? = null }'),
    'u/ShadowedObject.kt': use('class ShadowedObject { val field = object : Base() { fun make(): T? = null }.make() }'),
    'u/ShadowedJdk.kt': use('class ShadowedJdk : Thread() { val field: State? = null }'),
    'u/FreeFace.kt': use('class FreeFace : Face { val field: T? = null }'),
    'u/FreeOther.kt': use('class FreeOther : Base() { val field: V? = null }'),
    'u/FreeRunnable.kt': use('class FreeRunnable : Runnable { override fun run() {}\n val field: T? = null }'),
  });
  const { facts: { imports } } = extractFacts(root, { language: 'kotlin', config: config() });
  for (const file of fs.readdirSync(path.join(root, 'u'))) if (file !== 'Base.kt') {
    assert.equal(imports.some(i => i.from === `u/${file}` && i.to === 'p/T.kt'), file.startsWith('Free'), file);
  }
});

test('kotlin: star imports skip classifiers the file cannot see', t => {
  // kotlinc binds every one of these to kotlin.Result.
  const root = fixture(t, {
    'lib/build.gradle.kts': '', 'app/build.gradle.kts': '',
    'lib/src/main/kotlin/p/R.kt': 'package p\ninternal class Result\nopen class Outer { protected class Result }',
    'app/src/main/kotlin/u/Internal.kt': 'package u\nimport p.*\nclass Internal(val field: Result<Int>)',
    'app/src/main/kotlin/u/Protected.kt': 'package u\nimport p.Outer.*\nclass Protected(val field: Result<Int>)',
    'lib/src/main/kotlin/v/Same.kt': 'package v\nimport p.*\nclass Same(val field: Result)',
  });
  const { facts: { imports } } = extractFacts(root, { language: 'kotlin', config: config() });
  const target = file => imports.find(i => i.from.endsWith(file) && i.specifier === 'Result').to;
  assert.equal(target('Internal.kt'), undefined);
  assert.equal(target('Protected.kt'), undefined);
  assert.equal(target('Same.kt'), 'lib/src/main/kotlin/p/R.kt', 'the same module sees an internal classifier');
});

test('kotlin: a same-package file that did not parse keeps star-imported names unresolved', t => {
  const root = fixture(t, {
    'p/T.kt': 'package p\nclass T\nclass V',
    'u/Broken.kt': 'package u\nclass V { fun broken( }',
    'u/Use.kt': 'package u\nimport p.*\nclass Use(val guarded: V, val free: T)',
  });
  const { facts: { imports, parse_errors } } = extractFacts(root, { language: 'kotlin', config: config() });
  assert.deepEqual(parse_errors.map(error => error.path), ['u/Broken.kt']);
  const find = specifier => imports.find(i => i.from === 'u/Use.kt' && i.specifier === specifier);
  assert.equal(find('V').resolved, false);
  assert.equal(find('T').to, 'p/T.kt');
});

test('kotlin: a module cycle through star imports is reported', t => {
  const root = fixture(t, {
    'model/User.kt': 'package model\nimport service.*\nclass User(val service: UserService)',
    'service/UserService.kt': 'package service\nimport model.*\nclass UserService(val user: User)',
  });
  const { facts } = extractFacts(root, { language: 'kotlin', config: config() });
  const { diagnostics } = evaluateGraph(buildGraph(facts, config()), config(), facts);
  assert.ok(diagnostics.some(finding => finding.code === 'coupling/cycle'));
});

test('kotlin: a class with an unanalyzed superclass still resolves fully qualified names', t => {
  const root = fixture(t, {
    'b/Foo.kt': 'package com.b\nclass Foo',
    'a/Plain.kt': 'package com.a\nclass Plain : Activity() { val x: com.b.Foo? = null }',
    'a/Star.kt': 'package com.a\nimport com.b.*\nclass Star : Activity() { val x: com.b.Foo? = null; val y: Foo? = null }',
  });
  const { facts: { imports } } = extractFacts(root, { language: 'kotlin', config: config() });
  const find = (from, specifier) => imports.find(i => i.from === from && i.specifier === specifier);
  assert.equal(find('a/Plain.kt', 'com.b.Foo').to, 'b/Foo.kt');
  assert.equal(find('a/Star.kt', 'com.b.Foo').to, 'b/Foo.kt');
  assert.equal(find('a/Star.kt', 'Foo').resolved, false, 'the superclass may supply Foo');
});

test('kotlin: only the superclass itself decides whether a star import may bind', t => {
  // Each expectation was checked with kotlinc.
  const use = body => `package u\nimport p.*\n${body}`;
  const root = fixture(t, {
    'p/T.kt': 'package p\nclass T\nclass State',
    'u/Base.kt': 'package u\nannotation class Ann\nopen class Base\nopen class Plain<A>\nopen class Host { companion object Factory { class T } }',
    'u/Secondary.kt': use('class Secondary() : Base() { constructor(x: Int) : this()\n val field: T? = null }'),
    'u/Argument.kt': use('class Argument : Plain<String> { constructor() : super()\n val field: T? = null }'),
    'u/Annotated.kt': use('class Annotated : @Ann Thread() { val field: State? = null }'),
    'u/Companion.kt': use('class Companion : Host() { val field: T? = null }'),
  });
  const { facts: { imports } } = extractFacts(root, { language: 'kotlin', config: config() });
  const bound = file => imports.some(i => i.from === `u/${file}` && i.to === 'p/T.kt');
  assert.equal(bound('Secondary.kt'), true, 'a constructor parameter type is not a superclass');
  assert.equal(bound('Argument.kt'), true, 'a type argument is not a superclass');
  assert.equal(bound('Annotated.kt'), false, 'an annotated superclass may supply State');
  assert.equal(bound('Companion.kt'), true, 'a superclass companion does not pass its nested classes on');
});

test('kotlin: a private same-package classifier does not hide a star import', t => {
  const root = fixture(t, {
    'b/Foo.kt': 'package com.b\nclass Foo',
    'a/Hidden.kt': 'package com.a\nprivate class Foo {}\nprivate class Bar {}',
    'a/Use.kt': 'package com.a\nimport com.b.*\nclass Use(val foo: Foo, val bar: Bar)',
  });
  const { facts: { imports } } = extractFacts(root, { language: 'kotlin', config: config() });
  const find = specifier => imports.find(i => i.from === 'a/Use.kt' && i.specifier === specifier);
  assert.equal(find('Foo').to, 'b/Foo.kt');
  assert.equal(find('Bar').resolved, false);
});
