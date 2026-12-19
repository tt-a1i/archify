import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { TOOL_FILES, verifyTaskEquivalence } from '../benchmarks/cross-tool/equivalence.mjs';
import { evaluateSvg } from '../benchmarks/cross-tool/evaluate-svg.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const benchRoot = path.join(repoRoot, 'benchmarks', 'cross-tool');
const corpusDir = path.join(benchRoot, 'corpus');
const archifyBin = path.join(repoRoot, 'archify', 'bin', 'archify.mjs');

function listTasks() {
  return fs.readdirSync(corpusDir)
    .filter(name => fs.statSync(path.join(corpusDir, name)).isDirectory())
    .sort();
}

test('cross-tool benchmark ships 12 diverse tasks with all 5 strictly equivalent source files', () => {
  const tasks = listTasks();
  assert.equal(tasks.length, 12, 'Expected exactly 12 cross-tool benchmark tasks');

  const families = new Set();
  const difficulties = new Set();
  for (const id of tasks) {
    const taskDir = path.join(corpusDir, id);
    for (const file of ['manifest.json', ...Object.values(TOOL_FILES)]) {
      assert.ok(fs.existsSync(path.join(taskDir, file)), `${id} missing ${file}`);
    }
    const check = verifyTaskEquivalence(taskDir);
    assert.equal(check.ok, true, `${id} failed structural equivalence: ${JSON.stringify(check.results)}`);
    families.add(check.manifest.diagramFamily);
    difficulties.add(check.manifest.difficulty);
    assert.ok(check.manifest.nodes.length >= 4, `${id} has too few nodes`);
    assert.ok(check.manifest.edges.length >= 6, `${id} has too few edges`);
  }

  for (const required of ['architecture', 'workflow', 'sequence', 'dataflow', 'lifecycle', 'erd']) {
    assert.ok(families.has(required), `Missing diagram family: ${required}`);
  }
  for (const tier of ['easy', 'medium', 'hard']) {
    assert.ok(difficulties.has(tier), `Missing difficulty tier: ${tier}`);
  }
});

test('all 12 Archify benchmark sources pass real archify validate', () => {
  for (const id of listTasks()) {
    const taskDir = path.join(corpusDir, id);
    const manifest = JSON.parse(fs.readFileSync(path.join(taskDir, 'manifest.json'), 'utf8'));
    const input = path.join(taskDir, 'archify.json');
    const output = execFileSync(
      process.execPath,
      [archifyBin, 'validate', manifest.diagramFamily, input, '--json'],
      { cwd: repoRoot, encoding: 'utf8', timeout: 30000 },
    );
    const receipt = JSON.parse(output);
    assert.equal(receipt.ok, true, `${id} failed archify validate: ${output}`);
  }
});

test('evaluateSvg measures viewBox, projected fonts, CSS rules, overlaps, crossings, and ignores defs', () => {
  const invalid = evaluateSvg('<html><body>not svg</body></html>');
  assert.equal(invalid.validSvg, false);

  const synthetic = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 500" width="1000" height="500">
  <style>.label { font-size: 14px; }</style>
  <defs>
    <text x="10" y="10" font-size="2">Hidden Defs Text</text>
  </defs>
  <rect x="0" y="0" width="1000" height="500" fill="#fff"/>
  <g transform="translate(100, 100)">
    <rect x="0" y="0" width="120" height="60"/>
    <text x="60" y="34" text-anchor="middle" class="label">Node A</text>
    <text x="60" y="36" text-anchor="middle" font-size="14">Node A Overlap</text>
  </g>
  <path d="M 100 200 L 300 400" fill="none" stroke="#333" marker-end="url(#arrow)"/>
  <path d="M 100 400 C 180 280, 220 280, 300 200" fill="none" stroke="#333" marker-end="url(#arrow)"/>
</svg>`;
  const result = evaluateSvg(synthetic);
  assert.equal(result.validSvg, true);
  assert.equal(result.viewBox.width, 1000);
  assert.equal(result.viewBox.height, 500);
  assert.equal(result.rawFontPx.min, 14, 'Should ignore <defs> text and resolve CSS .label font-size');
  assert.equal(result.projectedFontPx.desktop1440x900.fitScale, 1.28);
  assert.equal(result.projectedFontPx.desktop1440x900.min, 17.92);
  assert.equal(result.textBoxOverlaps, 1);
  assert.equal(result.edgeCrossings.properCrossings, 1);
  assert.equal(result.clippingCount, 0);
});

test('run-benchmark.mjs --tools archify emits valid JSON and Markdown reports into a temp directory', () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-cross-tool-test-'));
  try {
    execFileSync(
      process.execPath,
      [
        path.join(benchRoot, 'run-benchmark.mjs'),
        '--tools', 'archify',
        '--tasks', 'k8s-ingress-path,redis-cache-aside',
        '--out', outDir,
        '--strict',
      ],
      { cwd: repoRoot, encoding: 'utf8', timeout: 60000 },
    );
    const jsonPath = path.join(outDir, 'report.json');
    const mdPath = path.join(outDir, 'report.md');
    assert.ok(fs.existsSync(jsonPath));
    assert.ok(fs.existsSync(mdPath));

    const report = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
    assert.equal(report.schemaVersion, 1);
    assert.equal(report.taskCount, 2);
    assert.equal(report.summary.archify.passed, 2);
    assert.equal(report.summary.archify.failed, 0);
    assert.equal(report.summary.archify.equivalencePassed, 2);
    for (const run of report.runs) {
      assert.equal(run.status, 'ok');
      assert.equal(run.validationOk, true);
      assert.equal(run.equivalenceOk, true);
      assert.equal(run.metrics.validSvg, true);
      assert.ok(run.svgBytes > 0);
      assert.ok(Number.isFinite(run.renderMs));
    }

    const md = fs.readFileSync(mdPath, 'utf8');
    assert.match(md, /# Cross-Tool Diagram Benchmark Report/);
    assert.match(md, /## Honest Trade-Offs/);
    assert.match(md, /k8s-ingress-path/);
    assert.match(md, /redis-cache-aside/);
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
  }
});
