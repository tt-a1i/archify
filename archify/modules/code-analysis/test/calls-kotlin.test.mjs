import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { runTask } from '../bin/task.mjs';
import { loadConfig, extractFacts } from '../lib/analysis.mjs';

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

test('kotlin: an unqualified fixed-arity call binds to the unique same-scope function', t => {
  const root = fixture(t, {
    'p1/Service.kt': `package p1
class Service {
  fun run() {
    validate()
  }
  fun validate() {
    check(true)
  }
}
`,
  });
  const { facts } = extractFacts(root, { language: 'kotlin', config: config() });
  const bound = facts.calls.filter(call => call.resolution === 'kotlin-scope-function');
  assert.equal(bound.length, 1);
  assert.equal(bound[0].target.name, 'validate');
  assert.equal(bound[0].file, 'p1/Service.kt');
});

function savedQuestions(t, source) {
  const entry = 'Entry.kt';
  const root = fixture(t, { [entry]: source });
  const { facts } = extractFacts(root, { language: 'kotlin' });
  const ask = async symbol => {
    fs.writeFileSync(path.join(root, 'raw-facts.json'), JSON.stringify(facts));
    const task = await runTask([root, '--root', root, '--question', 'Who calls this function?', '--entry', entry, '--function', symbol, '--format', 'json']);
    assert.equal(task.exitCode, 0);
    return JSON.parse(task.body);
  };
  return { entry, facts, ask };
}

test('kotlin: saved task questions follow exact function ranges and callers only for matching captures', async t => {
  const { entry, facts, ask } = savedQuestions(t, 'fun helper() = 1\nfun caller() = helper()\nfun other() = unknown()\n');
  const { calls } = await ask('caller');
  assert.equal(calls.coverage, 'available');
  assert.match(calls.bindingCoverage, /kotlin.*same-scope/);
  assert.equal(calls.total, 1);
  assert.deepEqual(calls.records[0].targetNavigation.location, { file: entry, name: 'helper', line: 1, column: 1 });
  const { callers } = await ask('helper');
  assert.equal(callers.total, 1);
  assert.equal(callers.records[0].navigation.location.line, 2);
  facts.callModel = 'kotlin-static-lexical-v99';
  assert.equal((await ask('helper')).callers.total, null);
  facts.repository.adapter = 'java-parser@3';
  await assert.rejects(ask('caller'), error => error.diagnostics[0].code === 'task/entry-invalid');
});

test('kotlin: saved questions never attribute recursion to a same-arity overload', async t => {
  const { facts, ask } = savedQuestions(t, `fun parse(n: Int): Int = if (n == 0) 0 else parse(n - 1)
fun parse(s: String): Int = s.length
`);
  assert.equal((await ask('parse(String)')).callers.total, 0);
  const { calls } = await ask('parse(Int)');
  assert.equal(calls.total, 1);
  assert.equal(calls.records[0].targetNavigation.status, 'unresolved');
  assert.equal(calls.records[0].fact.reason, 'ambiguous-binding');

  // Old captures could point at the String overload despite fresh source and ranges.
  facts.callModel = 'kotlin-static-lexical-v1';
  const call = facts.calls[0];
  delete call.reason;
  call.resolution = 'kotlin-scope-function';
  call.target = { name: 'parse', line: 2, column: 1 };
  assert.equal((await ask('parse(String)')).callers.total, null);
});

test('kotlin: self calls stay unresolved while a different-arity overload can bind', t => {
  const { facts } = savedQuestions(t, 'fun count(n: Int): Int = if (n > 0) count(n - 1) else count()\nfun count() = 0\n');
  assert.equal(facts.calls[0].resolution, 'unresolved');
  assert.equal(facts.calls[1].target.line, 2);
});

test('kotlin: fixed-arity overloads bind by exact arity, since no defaults or varargs apply', t => {
  const root = fixture(t, {
    'p1/Overloaded.kt': `package p1
class Overloaded {
  fun run() {
    pick()
  }
  fun pick() {}
  fun pick(input: Int) {}
}
`,
  });
  const { facts } = extractFacts(root, { language: 'kotlin', config: config() });
  const bound = facts.calls.filter(call => call.resolution === 'kotlin-scope-function');
  assert.equal(bound.length, 1);
  assert.equal(bound[0].target.line, 6);
});

test('kotlin: defaults and vararg candidates never bind', t => {
  const root = fixture(t, {
    'p1/Defaults.kt': `package p1
class Defaults {
  fun run() {
    pick()
    spread()
  }
  fun pick(input: Int = 1) {}
  fun spread(vararg items: Int) {}
}
`,
  });
  const { facts } = extractFacts(root, { language: 'kotlin', config: config() });
  assert.ok(!facts.calls.some(call => call.resolution === 'kotlin-scope-function'));
});

test('kotlin: constructor invocations are type references, never calls', t => {
  const root = fixture(t, {
    'p1/Thing.kt': 'package p1\nclass Thing\n',
    'p1/Make.kt': `package p1
class Make {
  fun run() {
    val thing = Thing()
  }
}
`,
  });
  const { facts } = extractFacts(root, { language: 'kotlin', config: config() });
  assert.ok(!facts.calls.some(call => call.resolution === 'kotlin-scope-function' && call.target?.name === 'Thing'));
  assert.ok(facts.imports.some(imp => imp.from === 'p1/Make.kt' && imp.specifier === 'Thing' && imp.resolved));
});

test('kotlin: receiver-qualified calls stay unresolved with supported reasons', t => {
  const root = fixture(t, {
    'p1/Chain.kt': `package p1
class Chain {
  fun run(other: Chain) {
    other.validate()
    this.helper()
  }
  fun validate() {}
  fun helper() {}
}
`,
  });
  const { facts } = extractFacts(root, { language: 'kotlin', config: config() });
  assert.ok(!facts.calls.some(call => call.resolution === 'kotlin-scope-function'));
  assert.ok(facts.calls.length >= 2);
});

test('kotlin: imported same-name functions win over scope binding', t => {
  const root = fixture(t, {
    'p1/helpers.kt': 'package p1\nfun helper() {}\n',
    'p2/Use.kt': `package p2
import p1.helper
class Use {
  fun run() {
    helper()
  }
  fun helper() {}
}
`,
  });
  const { facts } = extractFacts(root, { language: 'kotlin', config: config() });
  assert.ok(!facts.calls.some(call => call.resolution === 'kotlin-scope-function'));
});

test('kotlin: classes with supertypes produce no scope bindings', t => {
  const root = fixture(t, {
    'p1/Base.kt': 'package p1\nopen class Base\n',
    'p1/Derived.kt': `package p1
class Derived : Base() {
  fun run() {
    helper()
  }
  fun helper() {}
}
`,
  });
  const { facts } = extractFacts(root, { language: 'kotlin', config: config() });
  assert.ok(!facts.calls.some(call => call.resolution === 'kotlin-scope-function'));
});

test('kotlin: top-level functions bind within their file', t => {
  const root = fixture(t, {
    'p1/util.kt': `package p1
fun main() {
  helper()
}
fun helper() {}
`,
  });
  const { facts } = extractFacts(root, { language: 'kotlin', config: config() });
  const bound = facts.calls.filter(call => call.resolution === 'kotlin-scope-function');
  assert.equal(bound.length, 1);
  assert.equal(bound[0].target.name, 'helper');
});

test('kotlin: a function-value parameter shadows a top-level scope binding', t => {
  const root = fixture(t, {
    'p1/Shadow.kt': `package p1
fun work() {}
fun run(work: () -> Unit) {
  work()
}
`,
  });
  const { facts } = extractFacts(root, { language: 'kotlin', config: config() });
  assert.ok(!facts.calls.some(call => call.resolution === 'kotlin-scope-function'));
});

test('kotlin: a function-value parameter shadows a member scope binding', t => {
  const root = fixture(t, {
    'p1/Member.kt': `package p1
class Member {
  fun work() {}
  fun run(work: () -> Unit) {
    work()
  }
}
`,
  });
  const { facts } = extractFacts(root, { language: 'kotlin', config: config() });
  assert.ok(!facts.calls.some(call => call.resolution === 'kotlin-scope-function'));
});

test('kotlin: a local function value shadows a member scope binding', t => {
  const root = fixture(t, {
    'p1/Member.kt': `package p1
class Member {
  fun work() {}
  fun runLocal() {
    val work = { }
    work()
  }
}
`,
  });
  const { facts } = extractFacts(root, { language: 'kotlin', config: config() });
  assert.ok(!facts.calls.some(call => call.resolution === 'kotlin-scope-function'));
});

test('kotlin: local function-value shadowing ends with its containing block', t => {
  const root = fixture(t, {
    'p1/Member.kt': `package p1
class Member {
  fun work() {}
  fun runLocal() {
    work()
    if (true) {
      val work = { }
      work()
    }
    work()
  }
}
`,
  });
  const { facts } = extractFacts(root, { language: 'kotlin', config: config() });
  const bound = facts.calls.filter(call => call.resolution === 'kotlin-scope-function');
  assert.deepEqual(bound.map(call => call.line), [5, 10]);
});
