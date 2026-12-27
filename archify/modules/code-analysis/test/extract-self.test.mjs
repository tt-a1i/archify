// Self-bootstrap: extract the archify/ renderer package itself. These checks are
// the first half of the M1 acceptance gate (the second half is the module graph).
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { ARCHIFY_AVAILABLE, ARCHIFY_PACKAGE, EXTRACT_RUNNER, MODULE_ROOT } from './helpers.mjs';
import { schemaErrors } from '../extract/shared/schema.mjs';

const ARCHIFY = ARCHIFY_PACKAGE;
const SKIP = ARCHIFY_AVAILABLE ? false : 'set BAUIFY_ARCHIFY_ROOT to a tt-a1i/archify checkout';

function workspace(t) {
  const root = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'bauify-self-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const config = path.join(root, 'config.json');
  const selfConfig = JSON.parse(fs.readFileSync(new URL('../config/defaults.json', import.meta.url)));
  // Local test workspaces and analysis outputs are not part of the self fixture.
  selfConfig.exclude.push('modules/code-analysis/test/fixtures/**', '.validator-check-*/**', 'out/**');
  fs.writeFileSync(config, JSON.stringify(selfConfig));
  return { config, output: (name) => path.join(root, name) };
}

function edges(facts, from) {
  return facts.imports.filter((i) => i.from === from && i.resolved).map((i) => i.to).sort();
}

test('extract: archify/ self-bootstrap is deterministic and preserves known imports and roles', { skip: SKIP }, async (t) => {
  const { config, output } = workspace(t);
  const OUT_A = output('facts-a.json');
  const OUT_B = output('facts-b.json');
  // Both captures read the same checkout but have independent processes and
  // outputs. Wait for both children before releasing the temporary workspace.
  const capture = out => new Promise(resolve => {
    execFile(process.execPath, [EXTRACT_RUNNER, ARCHIFY, '--language', 'ts', '--config', config, '--out', out],
      { cwd: MODULE_ROOT, timeout: 60000 }, (error, stdout, stderr) => {
        resolve({ status: error ? error.code : 0, stdout, stderr, error });
      });
  });
  const [first, second] = await Promise.all([capture(OUT_A), capture(OUT_B)]);
  assert.equal(first.status, 0, `${first.stdout || ''}${first.stderr || ''}${first.error?.message || ''}`);
  assert.equal(second.status, 0, `${second.stdout || ''}${second.stderr || ''}${second.error?.message || ''}`);
  const text = fs.readFileSync(OUT_A, 'utf8');
  assert.equal(text, fs.readFileSync(OUT_B, 'utf8'));
  const facts = JSON.parse(text);
  assert.deepEqual(schemaErrors('raw-facts', facts), []);
  assert.equal(facts.unresolved.unknown, 0, 'every path-like import inside archify/ must resolve');
  assert.equal(facts.repository.sourceKind, 'working-tree');
  assert.equal(facts.repository.revision, null);
  assert.match(facts.repository.baseRevision, /^[a-f0-9]{40}$/);

  // renderers/shared/validator.mjs — verified by hand against its two import lines.
  assert.deepEqual(edges(facts, 'renderers/shared/validator.mjs'), [
    'renderers/shared/diagnostics.mjs',
    'renderers/shared/generated-validators.mjs',
  ]);
  // bin/archify.mjs reaches renderers through lazy dynamic imports via bin/cli/.
  const binImports = facts.imports.filter((i) => i.from === 'bin/archify.mjs' && i.resolved);
  assert.ok(binImports.length > 0);
  assert.ok(binImports.some((i) => i.kind === 'dynamic' && i.to === 'bin/cli/artifact-commands.mjs'));
  const artifactImports = facts.imports.filter((i) => i.from === 'bin/cli/artifact-commands.mjs' && i.resolved);
  assert.ok(artifactImports.some((i) => i.kind === 'dynamic' && i.to.startsWith('renderers/')));
  // roles: test wins over generated (test/generated-artifact-xml.test.mjs is a test).
  // The generated files carry the generated role, and vendored bundles
  // default to generated so they are not reported as first-party complexity.
  for (const f of facts.files) if (f.path.startsWith('test/')) assert.equal(f.role, 'test', f.path);
  for (const f of facts.files) if (f.path.includes('/extract/py/upstream/') || f.path.endsWith('/extract/py/analyze.mjs')) assert.equal(f.role, 'generated', f.path);
  const generated = facts.files.filter((f) => f.role === 'generated').map((f) => f.path);
  assert.ok(generated.includes('renderers/shared/generated-brand-marks.mjs'));
  assert.ok(generated.includes('renderers/shared/generated-architecture.mjs'));
  assert.ok(generated.includes('renderers/shared/generated-validators.mjs'));
  assert.ok(generated.includes('shared/vendor/html-parser.mjs'));
  assert.ok(generated.some((p) => p.startsWith('explainer/vendor/pele/chunks/')));
});
