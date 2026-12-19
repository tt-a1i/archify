#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { TOOL_FILES, verifyTaskEquivalence } from './equivalence.mjs';
import { evaluateSvg } from './evaluate-svg.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..', '..');
const CORPUS_DIR = path.join(HERE, 'corpus');
const ARCHIFY_BIN = path.join(REPO_ROOT, 'archify', 'bin', 'archify.mjs');

const ALL_TOOLS = ['archify', 'mermaid', 'd2', 'graphviz', 'plantuml'];

function parseArgs(argv) {
  const args = {
    tools: ['archify'],
    tasks: null,
    outDir: path.join(HERE, 'results'),
    strict: false,
    skipValidate: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--tools' && argv[i + 1]) {
      const value = argv[++i];
      args.tools = value === 'all' ? [...ALL_TOOLS] : value.split(',').map(s => s.trim()).filter(Boolean);
    } else if (arg === '--tasks' && argv[i + 1]) {
      args.tasks = argv[++i].split(',').map(s => s.trim()).filter(Boolean);
    } else if (arg === '--out' && argv[i + 1]) {
      args.outDir = path.resolve(argv[++i]);
    } else if (arg === '--strict') {
      args.strict = true;
    } else if (arg === '--skip-validate') {
      args.skipValidate = true;
    } else if (arg === '--help' || arg === '-h') {
      console.log(`Usage: node benchmarks/cross-tool/run-benchmark.mjs [options]

Options:
  --tools <list|all>   Comma-separated tools: ${ALL_TOOLS.join(',')} or "all" (default: archify)
  --tasks <list>       Optional comma-separated task IDs to run
  --out <dir>          Output directory for report.json and report.md (default: benchmarks/cross-tool/results)
  --skip-validate      Skip running \`archify validate\` before rendering Archify SVGs
  --strict             Exit non-zero if any equivalence check or available tool render fails`);
      process.exit(0);
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }
  const unknown = args.tools.filter(t => !ALL_TOOLS.includes(t));
  if (unknown.length) throw new Error(`Unknown tool(s): ${unknown.join(', ')}. Supported: ${ALL_TOOLS.join(', ')}`);
  return args;
}

function probeBinary(cmd, versionArgs) {
  const res = spawnSync(cmd, versionArgs, { encoding: 'utf8', timeout: 8000 });
  if (res.error) {
    if (res.error.code === 'ENOENT') {
      return { available: false, probeFailed: false, version: null, binary: cmd, error: null };
    }
    return { available: false, probeFailed: true, version: null, binary: cmd, error: res.error.message };
  }
  if (res.status !== 0) {
    const detail = (res.stderr || res.stdout || `exit code ${res.status}`).trim().split(/\r?\n/)[0].slice(0, 160);
    return { available: false, probeFailed: true, version: null, binary: cmd, error: detail };
  }
  const raw = `${res.stdout || ''}\n${res.stderr || ''}`.trim().split(/\r?\n/)[0] || 'unknown';
  return { available: true, probeFailed: false, version: raw.slice(0, 120), binary: cmd, error: null };
}

function detectTools() {
  let archifyVersion = null;
  try {
    archifyVersion = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'archify', 'package.json'), 'utf8')).version;
  } catch {
    archifyVersion = 'unknown';
  }
  return {
    archify: { available: true, version: `archify ${archifyVersion}`, binary: process.execPath },
    mermaid: probeBinary('mmdc', ['--version']),
    d2: probeBinary('d2', ['--version']),
    graphviz: probeBinary('dot', ['-V']),
    plantuml: probeBinary('plantuml', ['-version']),
  };
}

function detectGitSha() {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim();
  } catch {
    return null;
  }
}

function renderWithTool({ tool, task, taskDir, tmpDir, skipValidate }) {
  const inputPath = path.join(taskDir, TOOL_FILES[tool]);
  const outputPath = path.join(tmpDir, `${task.id}.${tool}.svg`);
  let validationOk = null;

  if (tool === 'archify' && !skipValidate) {
    const val = spawnSync(process.execPath, [ARCHIFY_BIN, 'validate', task.diagramFamily, inputPath, '--json'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      timeout: 30000,
    });
    try {
      const parsed = JSON.parse(val.stdout || '{}');
      validationOk = val.status === 0 && parsed.ok === true;
    } catch {
      validationOk = false;
    }
  }

  const start = performance.now();
  let res;
  if (tool === 'archify') {
    res = spawnSync(process.execPath, [ARCHIFY_BIN, 'export-svg', task.diagramFamily, inputPath, outputPath, '--theme', 'light'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      timeout: 45000,
    });
  } else if (tool === 'mermaid') {
    const mermaidConfigPath = path.join(tmpDir, 'mermaid-config.json');
    if (!fs.existsSync(mermaidConfigPath)) {
      fs.writeFileSync(mermaidConfigPath, JSON.stringify({ flowchart: { htmlLabels: false }, theme: 'default' }));
    }
    const args = ['-i', inputPath, '-o', outputPath, '-b', 'white', '-c', mermaidConfigPath];
    if (process.env.MERMAID_PUPPETEER_CONFIG) args.push('-p', process.env.MERMAID_PUPPETEER_CONFIG);
    res = spawnSync('mmdc', args, { encoding: 'utf8', timeout: 60000 });
  } else if (tool === 'd2') {
    res = spawnSync('d2', [inputPath, outputPath], { encoding: 'utf8', timeout: 45000 });
  } else if (tool === 'graphviz') {
    res = spawnSync('dot', ['-Tsvg', inputPath, '-o', outputPath], { encoding: 'utf8', timeout: 30000 });
  } else if (tool === 'plantuml') {
    const pumlOutDir = path.join(tmpDir, `puml-${task.id}`);
    fs.mkdirSync(pumlOutDir, { recursive: true });
    res = spawnSync('plantuml', ['-tsvg', '-o', pumlOutDir, inputPath], { encoding: 'utf8', timeout: 45000 });
    const produced = path.join(pumlOutDir, `${path.basename(inputPath, '.puml')}.svg`);
    if (res.status === 0 && fs.existsSync(produced)) {
      fs.copyFileSync(produced, outputPath);
    }
  }
  const renderMs = Math.round((performance.now() - start) * 100) / 100;

  if (res.error || res.status !== 0 || !fs.existsSync(outputPath)) {
    return {
      status: 'error',
      renderMs,
      validationOk,
      error: (res.error?.message || res.stderr || res.stdout || 'SVG output not produced').trim().slice(0, 500),
    };
  }

  const svgContent = fs.readFileSync(outputPath, 'utf8');
  const svgBytes = Buffer.byteLength(svgContent, 'utf8');
  const metrics = evaluateSvg(svgContent);
  return {
    status: metrics.validSvg ? 'ok' : 'invalid_svg',
    renderMs,
    validationOk,
    svgBytes,
    metrics,
  };
}

function avg(values) {
  const nums = values.filter(v => Number.isFinite(v));
  if (!nums.length) return null;
  return Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 100) / 100;
}

function summarizeByTool(selectedTools, toolEnv, runs) {
  const summary = {};
  for (const tool of selectedTools) {
    const entries = runs.filter(r => r.tool === tool);
    const ok = entries.filter(r => r.status === 'ok');
    const skipped = entries.filter(r => r.status === 'skipped');
    const failed = entries.filter(r => r.status === 'error' || r.status === 'invalid_svg' || r.status === 'probe_error');
    summary[tool] = {
      available: toolEnv[tool].available,
      probeFailed: Boolean(toolEnv[tool].probeFailed),
      probeError: toolEnv[tool].error || null,
      version: toolEnv[tool].version,
      total: entries.length,
      passed: ok.length,
      skipped: skipped.length,
      failed: failed.length,
      equivalencePassed: entries.filter(r => r.equivalenceOk).length,
      avgRenderMs: avg(ok.map(r => r.renderMs)),
      avgSvgBytes: avg(ok.map(r => r.svgBytes)),
      avgProperCrossings: avg(ok.map(r => r.metrics?.edgeCrossings?.properCrossings)),
      avgTextOverlaps: avg(ok.map(r => r.metrics?.textBoxOverlaps)),
      avgClippingCount: avg(ok.map(r => r.metrics?.clippingCount)),
      minProjectedFontDesktopPx: ok.length
        ? Math.min(...ok.map(r => r.metrics?.projectedFontPx?.desktop1440x900?.min).filter(Number.isFinite))
        : null,
      avgProjectedFontDesktopPx: avg(ok.map(r => r.metrics?.projectedFontPx?.desktop1440x900?.min)),
      avgCanvasUtilization: avg(ok.map(r => r.metrics?.canvasUtilization)),
    };
    if (!Number.isFinite(summary[tool].minProjectedFontDesktopPx)) {
      summary[tool].minProjectedFontDesktopPx = null;
    }
  }
  return summary;
}

function fmt(value, suffix = '') {
  return value === null || value === undefined ? '—' : `${value}${suffix}`;
}

function renderMarkdownReport(report) {
  const lines = [
    '# Cross-Tool Diagram Benchmark Report',
    '',
    `- **Generated at:** ${report.generatedAt}`,
    `- **Git commit:** \`${report.environment.gitSha || 'unknown'}\``,
    `- **Runtime:** Node ${report.environment.nodeVersion} (${report.environment.platform}/${report.environment.arch})`,
    `- **Tasks evaluated:** ${report.taskCount} (${report.selectedTools.join(', ')})`,
    '',
    '> **Honesty notice:** This report records only commands actually executed in this environment. Missing external renderers (`mmdc`, `d2`, `dot`, `plantuml`) are marked `skipped` — never estimated or fabricated. Run the included `benchmarks/cross-tool/Dockerfile` for a complete 5-tool comparison.',
    '',
    '## Tool Availability & Summary',
    '',
    '| Tool | Status | Version | Passed | Equivalence | Avg Render (ms) | Avg Crossings | Avg Text Overlaps | Avg Min Font @1440×900 | Avg Clipping | Avg Util. |',
    '| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
  ];

  for (const tool of report.selectedTools) {
    const s = report.summary[tool];
    const status = !s.available
      ? (s.probeFailed ? 'probe error' : 'skipped (not installed)')
      : s.failed === 0 ? 'ok' : `partial (${s.failed} failed)`;
    lines.push(
      `| ${tool} | ${status} | ${s.version || '—'} | ${s.passed}/${s.total} | ${s.equivalencePassed}/${s.total} | ${fmt(s.avgRenderMs)} | ${fmt(s.avgProperCrossings)} | ${fmt(s.avgTextOverlaps)} | ${fmt(s.avgProjectedFontDesktopPx, 'px')} | ${fmt(s.avgClippingCount)} | ${fmt(s.avgCanvasUtilization)} |`,
    );
  }

  lines.push(
    '',
    '## Per-Task Measurements (Executed Tools Only)',
    '',
    '| Task | Family | Tier | Nodes/Edges | Tool | Status | Equiv | Render (ms) | ViewBox | Crossings | Text Overlaps | Min Font @1440 | Min Font @1280 | Clips |',
    '| --- | --- | --- | ---: | --- | --- | --- | ---: | --- | ---: | ---: | ---: | ---: | ---: |',
  );

  for (const run of report.runs) {
    if (run.status === 'skipped') continue;
    const vb = run.metrics?.viewBox ? `${run.metrics.viewBox.width}×${run.metrics.viewBox.height}` : '—';
    lines.push(
      `| ${run.taskId} | ${run.diagramFamily} | ${run.difficulty} | ${run.nodeCount}/${run.edgeCount} | ${run.tool} | ${run.status} | ${run.equivalenceOk ? 'pass' : 'fail'} | ${fmt(run.renderMs)} | ${vb} | ${fmt(run.metrics?.edgeCrossings?.properCrossings)} | ${fmt(run.metrics?.textBoxOverlaps)} | ${fmt(run.metrics?.projectedFontPx?.desktop1440x900?.min, 'px')} | ${fmt(run.metrics?.projectedFontPx?.laptop1280x720?.min, 'px')} | ${fmt(run.metrics?.clippingCount)} |`,
    );
  }

  const skippedTools = report.selectedTools.filter(t => !report.summary[t].available);
  if (skippedTools.length) {
    lines.push(
      '',
      '## Skipped Tools (Reproduce via Docker)',
      '',
      `The following tools were not installed in this environment and were skipped: ${skippedTools.map(t => `\`${t}\``).join(', ')}.`,
      '',
      '```sh',
      'docker build -f benchmarks/cross-tool/Dockerfile -t archify-cross-tool-bench .',
      'docker run --rm -v "$PWD/benchmarks/cross-tool/results:/out" archify-cross-tool-bench --tools all --out /out',
      '```',
    );
  }

  if (report.equivalenceFailures?.length) {
    lines.push(
      '',
      '## Equivalence Failures (All 5 Source Formats)',
      '',
      '| Task | Format | Selected | Details |',
      '| --- | --- | --- | --- |',
    );
    for (const fail of report.equivalenceFailures) {
      const details = [
        fail.error,
        fail.missingNodes.length ? `missingNodes=${fail.missingNodes.join(',')}` : '',
        fail.extraNodes.length ? `extraNodes=${fail.extraNodes.join(',')}` : '',
        fail.missingEdges.length ? `missingEdges=${fail.missingEdges.join(',')}` : '',
        fail.extraEdges.length ? `extraEdges=${fail.extraEdges.join(',')}` : '',
        fail.missingAttributes.length ? `missingAttrs=${fail.missingAttributes.join(',')}` : '',
        fail.extraAttributes.length ? `extraAttrs=${fail.extraAttributes.join(',')}` : '',
        fail.sequenceOrderOk === false ? 'sequenceOrderMismatch' : '',
      ].filter(Boolean).join('; ');
      lines.push(`| ${fail.taskId} | ${fail.format} | ${fail.selected ? 'yes' : 'no'} | ${details || 'mismatch'} |`);
    }
  }

  lines.push(
    '',
    '## Honest Trade-Offs',
    '',
    '- **Mermaid wins on native embedding & zero-step authoring:** GitHub, GitLab, Notion, and Markdown renderers display Mermaid natively without external tooling, and hand-typing a 5-node flowchart takes seconds.',
    '- **D2 wins on concise text-first authoring & styling flexibility:** Clean declarative syntax with built-in SQL tables, containers, themes, and pluggable layout engines (`dagre`, `elk`, `tala`).',
    '- **Graphviz (`dot`) wins on raw throughput & massive graphs:** Native C layout engine renders hundreds or thousands of nodes in milliseconds with decades of proven hierarchical graph algorithms.',
    '- **PlantUML wins on broad UML coverage & ecosystem maturity:** Established support for sequence, class, component, activity, C4, and ERD diagrams across enterprise docs and IDE plugins.',
    '- **Archify targets deterministic engineering readability & interactive review artifacts:** Schema-validated structured IR with explicit orthogonal corridor/label clearance checks, embedded fonts, interactive Viewer HTML, offline `.excalidraw` export, and Story/PR diff packs — at the cost of a heavier JSON source and stricter layout constraints.',
    '',
    '## Methodology Limits',
    '',
    '- Static SVG evaluation in `evaluate-svg.mjs` estimates glyph bounding boxes without a headless browser. Use `benchmarks/diagram-quality/browser.mjs` when pixel-exact DOM/paint occlusion checks are required.',
    '- Crossing detection reuses `archify/renderers/shared/route-crossings.mjs`; cubic Bezier and arc commands emitted by Mermaid, Graphviz, and PlantUML are flattened to polylines before intersection testing.',
    '- Single-run wall-clock render times include CLI startup overhead (e.g., Node startup for Archify, JVM startup for PlantUML, headless Chromium startup for Mermaid CLI).',
    '',
  );

  return lines.join('\n');
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const toolEnv = detectTools();
  const availableTaskIds = fs.readdirSync(CORPUS_DIR)
    .filter(name => fs.statSync(path.join(CORPUS_DIR, name)).isDirectory())
    .sort();
  const unknownTaskIds = args.tasks?.filter(id => !availableTaskIds.includes(id)) ?? [];
  if (unknownTaskIds.length) throw new Error(`Unknown corpus task(s): ${unknownTaskIds.join(', ')}`);
  const selectedTaskIds = args.tasks ? availableTaskIds.filter(id => args.tasks.includes(id)) : availableTaskIds;
  if (!selectedTaskIds.length) throw new Error('No matching corpus tasks found.');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-cross-tool-'));
  const runs = [];
  const equivalenceFailures = [];
  let hasFailure = false;

  try {
    for (const id of selectedTaskIds) {
      const taskDir = path.join(CORPUS_DIR, id);
      const eq = verifyTaskEquivalence(taskDir);
      const task = eq.manifest;
      if (!eq.ok) {
        hasFailure = true;
        for (const [format, detail] of Object.entries(eq.results)) {
          if (!detail.ok) {
            equivalenceFailures.push({
              taskId: task.id,
              format,
              selected: args.tools.includes(format),
              error: detail.error || null,
              missingNodes: detail.missingNodes || [],
              extraNodes: detail.extraNodes || [],
              missingEdges: detail.missingEdges || [],
              extraEdges: detail.extraEdges || [],
              missingAttributes: detail.missingAttributes || [],
              extraAttributes: detail.extraAttributes || [],
              sequenceOrderOk: detail.sequenceOrderOk ?? null,
            });
          }
        }
      }

      for (const tool of args.tools) {
        const eqOk = eq.results[tool]?.ok === true;
        const workloadParity = eq.results[tool]?.workloadParity ?? 'full';
        if (!eqOk) hasFailure = true;

        if (!toolEnv[tool].available) {
          if (toolEnv[tool].probeFailed) {
            hasFailure = true;
            runs.push({
              taskId: task.id,
              diagramFamily: task.diagramFamily,
              difficulty: task.difficulty,
              nodeCount: task.nodes.length,
              edgeCount: task.edges.length,
              tool,
              status: 'probe_error',
              equivalenceOk: eqOk,
              workloadParity,
              error: `Binary "${toolEnv[tool].binary}" probe failed: ${toolEnv[tool].error}`,
            });
            continue;
          }
          runs.push({
            taskId: task.id,
            diagramFamily: task.diagramFamily,
            difficulty: task.difficulty,
            nodeCount: task.nodes.length,
            edgeCount: task.edges.length,
            tool,
            status: 'skipped',
            equivalenceOk: eqOk,
            workloadParity,
            reason: `Binary "${toolEnv[tool].binary}" not installed; run via benchmarks/cross-tool/Dockerfile`,
          });
          continue;
        }

        const rendered = renderWithTool({ tool, task, taskDir, tmpDir, skipValidate: args.skipValidate });
        if (rendered.status !== 'ok') hasFailure = true;
        runs.push({
          taskId: task.id,
          diagramFamily: task.diagramFamily,
          difficulty: task.difficulty,
          nodeCount: task.nodes.length,
          edgeCount: task.edges.length,
          tool,
          equivalenceOk: eqOk,
          workloadParity,
          ...rendered,
        });
      }
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  const report = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    environment: {
      gitSha: detectGitSha(),
      nodeVersion: process.version,
      platform: process.platform,
      arch: process.arch,
    },
    selectedTools: args.tools,
    taskCount: selectedTaskIds.length,
    toolEnv,
    equivalenceFailures,
    summary: summarizeByTool(args.tools, toolEnv, runs),
    runs,
  };

  fs.mkdirSync(args.outDir, { recursive: true });
  const jsonPath = path.join(args.outDir, 'report.json');
  const mdPath = path.join(args.outDir, 'report.md');
  fs.writeFileSync(jsonPath, `${JSON.stringify(report, null, 2)}\n`);
  fs.writeFileSync(mdPath, renderMarkdownReport(report));

  console.log(`Wrote ${jsonPath}`);
  console.log(`Wrote ${mdPath}`);
  for (const tool of args.tools) {
    const s = report.summary[tool];
    console.log(`- ${tool}: available=${s.available}, passed=${s.passed}/${s.total}, skipped=${s.skipped}, failed=${s.failed}, equiv=${s.equivalencePassed}/${s.total}`);
  }
  if (equivalenceFailures.length) {
    console.error(`Equivalence failures (${equivalenceFailures.length}):`);
    for (const fail of equivalenceFailures) {
      console.error(`- ${fail.taskId} [${fail.format}] (selected=${fail.selected}): ${fail.error || 'mismatch against manifest.json'}`);
    }
  }

  if (args.strict && hasFailure) process.exit(1);
}

main();
