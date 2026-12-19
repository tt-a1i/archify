import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { compareAgainstManifest, parseGraphvizSource, TOOL_FILES, verifyTaskEquivalence } from '../benchmarks/cross-tool/equivalence.mjs';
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

test('regressions: no Mermaid subgraph collisions, accurate SVG edge/background/foreignObject/PlantUML handling, strict --tasks validation', () => {
  // 1. No Mermaid subgraph ID collides with a node ID in the same diagram.
  for (const id of listTasks()) {
    const taskDir = path.join(corpusDir, id);
    const mmd = fs.readFileSync(path.join(taskDir, 'mermaid.mmd'), 'utf8');
    const manifest = JSON.parse(fs.readFileSync(path.join(taskDir, 'manifest.json'), 'utf8'));
    const nodeIds = new Set(manifest.nodes.map(n => n.id));
    const subgraphs = [...mmd.matchAll(/subgraph\s+([A-Za-z0-9_]+)\s*\[/g)].map(m => m[1]);
    for (const sub of subgraphs) {
      assert.equal(nodeIds.has(sub), false, `${id}/mermaid.mmd subgraph "${sub}" collides with node ID`);
    }
  }

  // 2. ERD attributes & sequence ordering & honest Graphviz parity tag.
  const erdEq = verifyTaskEquivalence(path.join(corpusDir, 'saas-tenancy-erd'));
  assert.equal(erdEq.ok, true);
  assert.equal(erdEq.results.graphviz.missingAttributes.length, 0);
  const seqEq = verifyTaskEquivalence(path.join(corpusDir, 'redis-cache-aside'));
  assert.equal(seqEq.ok, true);
  assert.equal(seqEq.results.graphviz.sequenceOrderOk, true);
  assert.equal(seqEq.results.graphviz.workloadParity, 'topology-ordered-edges-no-lifelines');

  // Negative cases: duplicate or missing Graphviz sequence step numbers must fail.
  const seqManifest = seqEq.manifest;
  const seqDot = fs.readFileSync(path.join(corpusDir, 'redis-cache-aside', 'graphviz.dot'), 'utf8');
  const dupDot = seqDot.replace('2. GET item:42', '1. GET item:42');
  assert.equal(compareAgainstManifest(seqManifest, parseGraphvizSource(dupDot)).sequenceOrderOk, false);
  const missingDot = seqDot.replace('2. GET item:42', 'GET item:42');
  assert.equal(compareAgainstManifest(seqManifest, parseGraphvizSource(missingDot)).sequenceOrderOk, false);

  // 3. Graphviz full-canvas background polygon excluded from canvasUtilization.
  const gvSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 200" width="400" height="200">
    <g transform="translate(0,200)">
      <polygon fill="white" points="0,0 0,-200 400,-200 400,0"/>
      <rect x="100" y="-120" width="100" height="40" fill="#eee"/>
    </g>
  </svg>`;
  const gvMetrics = evaluateSvg(gvSvg);
  assert.ok(gvMetrics.canvasUtilization < 0.2, `Expected background polygon excluded, got ${gvMetrics.canvasUtilization}`);

  // 4. foreignObject labels counted as unmeasured rather than silently clean.
  const foSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 100">
    <foreignObject x="10" y="10" width="100" height="30"><div><span>HTML Label</span></div></foreignObject>
  </svg>`;
  assert.equal(evaluateSvg(foSvg).unmeasuredForeignObjectTexts, 1);

  // 5. Archify legend swatches excluded & data-composition-edge-from counted cleanly.
  const archSeq = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 400">
    <path data-composition-edge-from="a" data-composition-edge-to="b" d="M 100 100 L 300 100" stroke="#000" marker-end="url(#arr)"/>
    <g data-legend="">
      <path d="M 20 350 L 60 350" stroke="#000" marker-end="url(#arr)"/>
      <text x="70" y="354" font-size="12">request</text>
    </g>
  </svg>`;
  const archSeqMetrics = evaluateSvg(archSeq);
  assert.equal(archSeqMetrics.edgeCountDetected, 1);
  assert.equal(archSeqMetrics.edgeCrossings.comparedEdges, 1);

  // 6. PlantUML sequence message lines paired with standalone arrowhead polygons (ignoring vertical lifelines).
  const pumlSeq = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300">
    <line x1="80" y1="40" x2="80" y2="260" stroke="#666"/>
    <line x1="80" y1="120" x2="280" y2="120" stroke="#181818"/>
    <polygon points="272,116 282,120 272,124" fill="#181818"/>
  </svg>`;
  const pumlMetrics = evaluateSvg(pumlSeq);
  assert.equal(pumlMetrics.edgeCountDetected, 1);
  assert.equal(pumlMetrics.edgeCrossings.comparedEdges, 1);

  // 7. Unknown --tasks ID throws non-zero instead of silently omitting it.
  let failed = false;
  try {
    execFileSync(
      process.execPath,
      [path.join(benchRoot, 'run-benchmark.mjs'), '--tools', 'archify', '--tasks', 'k8s-ingress-path,does-not-exist'],
      { cwd: repoRoot, encoding: 'utf8', stdio: 'pipe' },
    );
  } catch (err) {
    failed = true;
    assert.match(err.stderr || '', /does-not-exist/);
  }
  assert.equal(failed, true, 'Expected run-benchmark.mjs to fail on unknown task ID');

  // 8. CodeRabbit regressions: malformed XML, direct <clipPath>, and elliptical arc crossing sampling.
  assert.equal(evaluateSvg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">').validSvg, false);
  const clipSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100">
    <clipPath id="c"><text x="10" y="10" font-size="3">Hidden Clip</text></clipPath>
    <text x="50" y="50" font-size="14">Visible</text>
  </svg>`;
  assert.equal(evaluateSvg(clipSvg).rawFontPx.min, 14, 'Direct <clipPath> text must be ignored');
  const arcSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 200">
    <path d="M 50 150 A 100 100 0 0 1 250 150" fill="none" stroke="#000" marker-end="url(#a)"/>
    <path d="M 150 20 L 150 120" fill="none" stroke="#000" marker-end="url(#a)"/>
  </svg>`;
  assert.equal(evaluateSvg(arcSvg).edgeCrossings.properCrossings, 1, 'Arc curve must be sampled rather than using straight chord');
});
