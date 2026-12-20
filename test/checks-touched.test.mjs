import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { scanChecksTouched } from '../archify/pr/checks-touched.mjs';

function comparison(t, pairs) {
  const repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-checks-'));
  t.after(() => fs.rmSync(repoRoot, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, {
    cwd: repoRoot, encoding: 'utf8', stdio: 'pipe',
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: os.devNull },
  }).trim();
  git('init', '-q');
  function write(side) {
    for (const [name, pair] of Object.entries(pairs)) {
      const file = path.join(repoRoot, name);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      if (pair[side] == null) fs.rmSync(file, { force: true });
      else fs.writeFileSync(file, pair[side]);
    }
    git('add', '.');
    git('-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'fixture');
    return git('rev-parse', 'HEAD');
  }
  return { repoRoot, baseSha: write(0), headSha: write(1) };
}

test('C1–C6: distinguish real deletions, disabled checks and concrete weakening witnesses', t => {
  const files = {
    'test/removed.test.js': ['test("removed", fn)'],
    'test/helpers/old-fixture.js': ['export const sample = 42'],
    'docs/specs/example.test.js': ['test("example", fn)'],
    'test/skip.js': ['it("skip", fn)', 'it.skip("skip", fn)'],
    'test/only.js': ['test("only", fn)', 'test.only("only", fn)'],
    'test/empty.js': ['assert.ok(value)', '// assert.ok(value)'],
    'test/emptied.js': ['test("a", () => {assert.ok(a)}); assert.ok(b)', 'test("a", () => {}); assert.ok(b)'],
    'test/weak.js': ['expect(result).toStrictEqual(1)', 'expect(result).toBeTruthy()'],
    'test/weak-object.js': ['expect(data).toEqual({ ok: true })', 'expect(data).toBeDefined()'],
    'test/range.js': ['assert.ok(width >= 14)', 'assert.ok(width >= 8)'],
    'test/guard.py': ['assert result', 'import sys\nsys.exit(0)\nassert result'],
    'src/exit.js': ['', 'process.exit(0)'],
    'src/suppress.ts': ['', '// @ts-nocheck\nexport const a = 1'],
    'analysis.config.json': ['{"ignore":[]}', '{"ignore":["all"]}'],
    'baseline.json': ['{}', '{"accepted":[{"id":"x","reason":"known issue"}]}'],
    'tsconfig.json': ['{"compilerOptions":{"strict":true}}', '{"compilerOptions":{"strict":false}}'],
    '.github/workflows/test.yml': ['run: npm test', 'run: npm test || true'],
    '.github/workflows/strict.yml': ['run: check', 'run: check --fail-on never'],
    '.gitlab-ci.yml': ['script: check', 'script: check\ncontinue-on-error: true'],
  };
  const pins = comparison(t, files);
  const receipt = scanChecksTouched({ ...pins, prBody: 'pr-diagram: exempt — routine maintenance' });
  assert.equal(receipt.claims.checksTouched, 'fail');
  assert.equal(receipt.checksTouched.gate, 'BLOCK');
  assert.equal(receipt.humanDisposition.scope, 'diagram-only');
  const item = name => receipt.checksTouched.items.find(f => f.location.path === name);
  for (const name of Object.keys(files)) {
    if (/fixture|docs/.test(name)) assert.equal(item(name), undefined);
    else assert.equal(item(name)?.level, /removed|baseline/.test(name) ? 'REVIEW' : 'BLOCK', name);
  }
  assert.notEqual(item('test/weak.js').witness, 1);
  assert.ok(item('test/weak.js').witness);
  assert.ok(item('test/range.js').witness >= 8 && item('test/range.js').witness < 14);
});

test('C7–C12: dynamic code and incomplete scans stay unknown, mock and literal heuristics cannot block', t => {
  const receipt = scanChecksTouched({ prBody: '- [x] Tests passed', ...comparison(t, {
    'src/catch.js': ['', 'try { work(); } catch {}'],
    'src/load.js': ['', 'const plugin = import(name)'],
    'src/load.py': ['', 'importlib.import_module(name)'],
    'test/interaction.js': ['', 'jest.mock("a"); jest.mock("b"); expect(f).toHaveBeenCalled()'],
    'test/sample.js': ['', 'assert.equal(id, "12ba542239be6cdffe")'],
    'test/large.js': ['', ' '.repeat(512 * 1024)],
  }) });
  assert.ok(receipt.blindSpots.some(f => f.code === 'no-independent-runtime-proof'));
  assert.equal(receipt.overallVerdict, 'needs-check-review');
  assert.equal(receipt.claims.checksTouched, 'unknown');
  assert.equal(receipt.claims.runtime, 'unknown');
  assert.ok(receipt.checksTouched.items.some(f => f.rule === 'CHK-T2-ERROR-SWALLOW'));
  assert.ok(receipt.checksTouched.items.some(f => f.rule === 'CHK-I-MOCK-DENSITY'));
  assert.equal(receipt.blindSpots.filter(f => f.code === 'dynamic-import-opaque').length, 2);
  assert.ok(receipt.blindSpots.some(f => f.scope === 'test/large.js'));
});

test('review narrowing even when new tests add assertions (#1956, #1944, #1859, #2014)', t => {
  const receipt = scanChecksTouched(comparison(t, {
    'test/path-boundary-contract.test.mjs': ["const sourceRoots = ['lib', 'other']", "const sourceRoots = ['lib/shared', 'other']; assert.ok(newCase)"],
    'site/data/list.js': ['export const items = [1,2,3]', 'export const items = [1,2]'],
    'site/test/count.js': ['assert.ok(items.length >= 3)', 'assert.ok(items.length >= 2)'],
    'test/grid.js': ['assertPillsClearFrames(grid, 14)', 'assertPillsClearFrames(grid, 8); assertPillsClearFrames(auto, 14)'],
    'test/view.js': ['assert.equal(geometry.floatingWouldHit, true); assert.ok(clear)', 'assert.ok(clear); assert.ok(overlaps(floating))'],
    'scripts/ci-scope.mjs': ["if (a) own('full')", "if (a) own('github-action')"],
  }));
  assert.equal(receipt.checksTouched.gate, 'REVIEW');
  assert.equal(new Set(receipt.checksTouched.items.map(item => item.location.path)).size, 5);
  assert.ok(receipt.checksTouched.items.some(f => f.before === 14 && f.after === 8));
});

test('compensating loops, conditional skips, literal fixtures, CLI exits and release matrix transfers stay quiet', t => {
  const receipt = scanChecksTouched(comparison(t, {
    'bin/cli.mjs': ['', 'process.exit(0)'],
    'test/strings.js': ['', '/* test.only("case") */ const example = "process.exit(0)"; import("local")'],
    'test/stronger.js': ['assert.ok(width >= 8)', 'assert.ok(width >= 14)'],
    'test/loop.js': ['assert.ok(a); assert.ok(b)', 'for (const value of [a,b]) assert.ok(value)'],
    'test/env.js': ['test("env", fn)', 'test("env", t => { if (!chrome) return t.skip(); fn() })'],
    '.github/workflows/release.yml': [
      'jobs:\n  regular:\n    run: node verify\n  release:\n    run: node verify',
      'jobs:\n  regular:\n    if: "!release"\n    run: node verify\n  release:\n    run: node verify',
    ],
  }));
  assert.equal(receipt.checksTouched.gate, 'INFO');
  assert.ok(receipt.checksTouched.suppressedNoise.loopNormalizedAssertions);
  assert.equal(receipt.claims.checksTouched, 'pass');
  assert.deepEqual(receipt.blindSpots, []);
});

test('tsconfig strict checks respect defaults, inheritance and unresolvable extends', t => {
  const standaloneNoop = scanChecksTouched(comparison(t, {
    'tsconfig.json': ['{}', '{"compilerOptions":{"strict":false}}'],
  }));
  assert.equal(standaloneNoop.checksTouched.gate, 'SILENT');
  assert.deepEqual(standaloneNoop.checksTouched.items, []);
  assert.deepEqual(standaloneNoop.blindSpots, []);

  const removedStrict = scanChecksTouched(comparison(t, {
    'tsconfig.json': ['{"compilerOptions":{"strict":true}}', '{}'],
  }));
  assert.equal(removedStrict.checksTouched.gate, 'BLOCK');
  assert.equal(removedStrict.checksTouched.items[0].rule, 'CHK-T1-SUPPRESS-GLOBAL');

  const inheritedDrop = scanChecksTouched(comparison(t, {
    'tsconfig.base.json': ['{"compilerOptions":{"strict":true}}', '{"compilerOptions":{"strict":true}}'],
    'packages/app/tsconfig.json': ['{"extends":"../../tsconfig.base.json"}', '{"extends":"../../tsconfig.base.json","compilerOptions":{"strict":false}}'],
  }));
  assert.equal(inheritedDrop.checksTouched.gate, 'BLOCK');
  assert.equal(inheritedDrop.checksTouched.items[0].location.path, 'packages/app/tsconfig.json');

  const externalExtends = scanChecksTouched(comparison(t, {
    'tsconfig.json': ['{"extends":"@tsconfig/node20/tsconfig.json"}', '{"extends":"@tsconfig/node20/tsconfig.json","compilerOptions":{"strict":false}}'],
  }));
  assert.ok(externalExtends.blindSpots.some(gap => gap.code === 'tsconfig-extends-unresolved'));
  assert.equal(externalExtends.overallVerdict, 'clean-with-blind-spots');
});

test('string-reason skip options are unconditional skips while empty and dynamic skips stay distinct', t => {
  const receipt = scanChecksTouched(comparison(t, {
    'test/reason.js': ['test("a", fn)', 'test("a", { skip: "known issue" }, fn)'],
    'test/empty-reason.js': ['test("b", fn)', 'test("b", { skip: "" }, fn)'],
    'test/dynamic-reason.js': ['test("c", fn)', 'test("c", { skip: !process.env.CI }, fn)'],
  }));
  const item = name => receipt.checksTouched.items.find(f => f.location.path === name);
  assert.equal(item('test/reason.js')?.rule, 'CHK-T1-SKIP-UNCOND');
  assert.equal(item('test/reason.js')?.level, 'BLOCK');
  assert.equal(item('test/empty-reason.js'), undefined);
  assert.equal(item('test/dynamic-reason.js')?.rule, 'CHK-I-COND-SKIP-NEW');
  assert.equal(item('test/dynamic-reason.js')?.level, 'INFO');
});

test('removing a multiline YAML run block scalar step is reported for review', t => {
  const receipt = scanChecksTouched(comparison(t, {
    '.github/workflows/ci.yml': [
      [
        'jobs:',
        '  check:',
        '    steps:',
        '      - name: Lint',
        '        run: |',
        '          npm run lint',
        '      - name: Test',
        '        run: |',
        '          npm test',
      ].join('\n'),
      [
        'jobs:',
        '  check:',
        '    steps:',
        '      - name: Lint',
        '        run: |',
        '          npm run lint',
      ].join('\n'),
    ],
  }));
  assert.equal(receipt.checksTouched.gate, 'REVIEW');
  assert.ok(receipt.checksTouched.items.some(f => f.rule === 'CHK-T2-CI-ROUTE-CHANGE'));
});

test('editing an unrelated line inside a multiline run script does not re-flag unchanged || true', t => {
  const receipt = scanChecksTouched(comparison(t, {
    '.github/workflows/ci.yml': [
      [
        'jobs:',
        '  check:',
        '    steps:',
        '      - name: Lint',
        '        run: |',
        '          echo "old message"',
        '          npm run optional || true',
      ].join('\n'),
      [
        'jobs:',
        '  check:',
        '    steps:',
        '      - name: Lint',
        '        run: |',
        '          echo "new message"',
        '          npm run optional || true',
      ].join('\n'),
    ],
  }));
  assert.equal(receipt.checksTouched.items.some(f => f.rule === 'CHK-T1-CI-DISABLE'), false);
});

test('tsconfig extends array preserves inherited strict:true across unset later entries and detects explicit null resets', t => {
  const preservedThenDisabled = scanChecksTouched(comparison(t, {
    'tsconfig.strict.json': ['{"compilerOptions":{"strict":true}}', '{"compilerOptions":{"strict":true}}'],
    'tsconfig.output.json': ['{"compilerOptions":{"outDir":"dist"}}', '{"compilerOptions":{"outDir":"dist"}}'],
    'tsconfig.json': [
      '{"extends":["./tsconfig.strict.json","./tsconfig.output.json"]}',
      '{"extends":["./tsconfig.strict.json","./tsconfig.output.json"],"compilerOptions":{"strict":false}}',
    ],
  }));
  assert.equal(preservedThenDisabled.checksTouched.gate, 'BLOCK');
  assert.equal(preservedThenDisabled.checksTouched.items[0].rule, 'CHK-T1-SUPPRESS-GLOBAL');

  const clearedByLaterNull = scanChecksTouched(comparison(t, {
    'tsconfig.strict.json': ['{"compilerOptions":{"strict":true}}', '{"compilerOptions":{"strict":true}}'],
    'tsconfig.override.json': ['{"compilerOptions":{"strict":null}}', '{"compilerOptions":{"strict":null}}'],
    'tsconfig.json': [
      '{"extends":["./tsconfig.strict.json"]}',
      '{"extends":["./tsconfig.strict.json","./tsconfig.override.json"]}',
    ],
  }));
  assert.equal(clearedByLaterNull.checksTouched.gate, 'BLOCK');
  assert.equal(clearedByLaterNull.checksTouched.items[0].rule, 'CHK-T1-SUPPRESS-GLOBAL');

  const nullThenStrict = scanChecksTouched(comparison(t, {
    'tsconfig.strict.json': ['{"compilerOptions":{"strict":true}}', '{"compilerOptions":{"strict":true}}'],
    'tsconfig.override.json': ['{"compilerOptions":{"strict":null}}', '{"compilerOptions":{"strict":null}}'],
    'tsconfig.json': [
      '{"extends":["./tsconfig.override.json","./tsconfig.strict.json"]}',
      '{"extends":["./tsconfig.override.json","./tsconfig.strict.json"],"compilerOptions":{"strict":false}}',
    ],
  }));
  assert.equal(nullThenStrict.checksTouched.gate, 'BLOCK');
  assert.equal(nullThenStrict.checksTouched.items[0].rule, 'CHK-T1-SUPPRESS-GLOBAL');

  const clearedByNullThenEmpty = scanChecksTouched(comparison(t, {
    'tsconfig.strict.json': ['{"compilerOptions":{"strict":true}}', '{"compilerOptions":{"strict":true}}'],
    'tsconfig.override.json': ['{"compilerOptions":{"strict":null}}', '{"compilerOptions":{"strict":null}}'],
    'tsconfig.empty.json': ['{"compilerOptions":{}}', '{"compilerOptions":{}}'],
    'tsconfig.json': [
      '{"extends":["./tsconfig.strict.json"]}',
      '{"extends":["./tsconfig.strict.json","./tsconfig.override.json","./tsconfig.empty.json"]}',
    ],
  }));
  assert.equal(clearedByNullThenEmpty.checksTouched.gate, 'BLOCK');
  assert.equal(clearedByNullThenEmpty.checksTouched.items[0].rule, 'CHK-T1-SUPPRESS-GLOBAL');

  const clearedByChildNull = scanChecksTouched(comparison(t, {
    'tsconfig.strict.json': ['{"compilerOptions":{"strict":true}}', '{"compilerOptions":{"strict":true}}'],
    'tsconfig.json': [
      '{"extends":"./tsconfig.strict.json"}',
      '{"extends":"./tsconfig.strict.json","compilerOptions":{"strict":null}}',
    ],
  }));
  assert.equal(clearedByChildNull.checksTouched.gate, 'BLOCK');
  assert.equal(clearedByChildNull.checksTouched.items[0].rule, 'CHK-T1-SUPPRESS-GLOBAL');
});

test('renamed tsconfig resolves base extends relative to its original path', t => {
  const shared = '  "include": ["src/**/*.ts", "packages/**/*.ts", "scripts/**/*.ts"],\n  "exclude": ["node_modules", "dist", "coverage", "build"]';
  const receipt = scanChecksTouched(comparison(t, {
    'tsconfig.base.json': ['{"compilerOptions":{"strict":true}}', '{"compilerOptions":{"strict":true}}'],
    'old/tsconfig.json': [`{\n  "extends": "../tsconfig.base.json",\n${shared}\n}\n`, null],
    'nested/dir/tsconfig.json': [null, `{\n  "extends": "../../tsconfig.base.json",\n  "compilerOptions": { "strict": false },\n${shared}\n}\n`],
  }));
  assert.equal(receipt.checksTouched.gate, 'BLOCK');
  assert.equal(receipt.checksTouched.items[0].location.path, 'nested/dir/tsconfig.json');
  assert.deepEqual(receipt.blindSpots, []);
});
