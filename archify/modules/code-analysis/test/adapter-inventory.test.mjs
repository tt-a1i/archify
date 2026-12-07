import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { otherLanguageFiles, selectAdapter } from '../extract/index.mjs';
import { loadConfig } from '../lib/analysis.mjs';

test('adapter selection and coverage each share one source inventory', t => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-adapter-inventory-'));
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }));
  const root = path.join(fs.realpathSync(scratch), 'project');
  for (const directory of ['src', 'dist']) fs.mkdirSync(path.join(root, directory), { recursive: true });
  for (let i = 0; i < 8; i++) fs.writeFileSync(path.join(root, 'src', `file${i}.ts`), '');
  fs.writeFileSync(path.join(root, 'src/tools.py'), '');
  fs.writeFileSync(path.join(root, 'dist/ignored.py'), '');
  fs.writeFileSync(path.join(root, 'src/ignored.d.ts'), '');
  const external = path.join(scratch, 'external');
  fs.mkdirSync(external);
  fs.writeFileSync(path.join(external, 'linked.go'), '');
  fs.symlinkSync(external, path.join(root, 'src/linked'), process.platform === 'win32' ? 'junction' : 'dir');

  const config = loadConfig();
  const visited = [];
  const readdirSync = fs.readdirSync;
  fs.readdirSync = (dir, options) => {
    visited.push(path.relative(root, dir));
    return readdirSync(dir, options);
  };
  try {
    assert.equal(selectAdapter(root, config, 'ts').id, 'ts');
    assert.deepEqual(visited.splice(0), []);

    const message = 'More than one language adapter matches (ts: 8 files, py: 1 file); choose one explicitly.';
    assert.throws(() => selectAdapter(root, config), {
      name: 'DiagnosticError',
      message,
      diagnostics: [{
        code: 'extract/adapter-ambiguous', severity: 'error', message,
        subject: { root },
        evidence: { detected: ['ts', 'py'], counts: [{ adapter: 'ts', files: 8 }, { adapter: 'py', files: 1 }] },
        supportedFixes: ['pass --language ts (8 files)', 'pass --language py (1 file)'],
      }],
    });
    assert.deepEqual(visited.splice(0), ['', 'src']);

    fs.writeFileSync(path.join(root, 'src/file8.ts'), '');
    assert.equal(selectAdapter(root, config).id, 'ts', '9 of 10 files meets the 90% cutoff');
    assert.deepEqual(visited.splice(0), ['', 'src']);

    fs.writeFileSync(path.join(root, 'src/Main.java'), '');
    fs.writeFileSync(path.join(root, 'src/main.go'), '');
    fs.writeFileSync(path.join(root, 'src/lib.rs'), '');
    fs.writeFileSync(path.join(root, 'src/page.php'), '');
    const otherSources = [
      { adapter: 'py', files: 1 }, { adapter: 'java', files: 1 },
      { adapter: 'go', files: 1 }, { adapter: 'rust', files: 1 }, { adapter: 'php', files: 1 },
    ];
    // A selected C++ adapter already covers C, leaving just the shared walk.
    assert.deepEqual(otherLanguageFiles(root, config, 'cpp'), [{ adapter: 'ts', files: 9 }, ...otherSources]);
    assert.deepEqual(visited.splice(0), ['', 'src']);

    // C and C++ keep their compilation source inventories while still reporting counts.
    fs.writeFileSync(path.join(root, 'src/native.c'), 'int main(void) { return 0; }\n');
    fs.writeFileSync(path.join(root, 'src/native.cpp'), 'int helper() { return 1; }\n');
    assert.deepEqual(otherLanguageFiles(root, config, 'ts'), [
      ...otherSources,
      { adapter: 'c', files: 1 },
      { adapter: 'cpp', files: 1 },
    ]);
    assert.ok(visited.length <= 6 && visited.includes('') && visited.includes('src'));
    visited.splice(0);
  } finally {
    fs.readdirSync = readdirSync;
  }
});
