import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { BAKE_PRESETS, BAKE_THEMES } from '../archify/renderers/shared/svg-bake.mjs';
import { exportExcalidrawArtifact, svgToExcalidraw } from '../archify/renderers/shared/excalidraw-export.mjs';
import { exportSvgArtifacts } from '../archify/renderers/shared/svg-export.mjs';
import { ALL_DIAGRAM_TYPES, NATIVE_DIAGRAM_TYPES, SVG_DIAGRAM_TYPES } from '../archify/renderers/shared/diagram-types.mjs';
import { createMcpServer } from '../archify/mcp/server.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cliPath = path.join(root, 'archify/bin/archify.mjs');
const radialExample = path.join(root, 'archify/examples/radial.canvas.json');

function runCli(args, cwd = root) {
  return spawnSync(process.execPath, [cliPath, ...args], {
    cwd,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  });
}

test('diagram type registries preserve 10 native, 11 svg, and 12 total types', () => {
  assert.equal(NATIVE_DIAGRAM_TYPES.length, 10);
  assert.equal(NATIVE_DIAGRAM_TYPES.includes('canvas'), false);
  assert.equal(SVG_DIAGRAM_TYPES.length, 11);
  assert.equal(SVG_DIAGRAM_TYPES.includes('canvas'), true);
  assert.equal(SVG_DIAGRAM_TYPES.includes('explainer'), false);
  assert.equal(ALL_DIAGRAM_TYPES.length, 12);
  assert.equal(ALL_DIAGRAM_TYPES.includes('canvas'), true);
  assert.equal(ALL_DIAGRAM_TYPES.includes('explainer'), true);
});

test('doctor succeeds and keeps draft guides scoped to the 10 native types', () => {
  const result = runCli(['doctor']);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /\[ok\] canvas renderer, schema, and example/);
  assert.match(result.stdout, /\[ok\] Draft guide dependencies \(10 native types\)/);
  assert.match(result.stdout, /Archify is ready\./);
});

test('CLI validate, render, deliver, check --require-provenance, and export-svg work end-to-end for canvas', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-canvas-cli-'));
  try {
    const val = runCli(['validate', 'canvas', radialExample, '--json'], dir);
    assert.equal(val.status, 0, val.stderr || val.stdout);
    const valReceipt = JSON.parse(val.stdout);
    assert.equal(valReceipt.ok, true);
    assert.equal(valReceipt.type, 'canvas');
    assert.equal(valReceipt.composition.status, 'pass');
    assert.equal(valReceipt.composition.metrics.semanticNodes, 7);
    assert.equal(valReceipt.composition.metrics.semanticEdges, 6);

    const outHtml = path.join(dir, 'radial.html');
    const del = runCli(['deliver', 'canvas', radialExample, outHtml, '--no-update-notice', '--json'], dir);
    assert.equal(del.status, 0, del.stderr || del.stdout);
    const delReceipt = JSON.parse(del.stdout);
    assert.equal(delReceipt.ok, true);
    assert.equal(delReceipt.type, 'canvas');

    const chk = runCli(['check', outHtml, '--require-provenance'], dir);
    assert.equal(chk.status, 0, chk.stderr || chk.stdout);
    const chkReceipt = JSON.parse(chk.stdout);
    assert.equal(chkReceipt.ok, true);
    assert.equal(chkReceipt.family, 'canvas');
    assert.equal(chkReceipt.provenance, 'current');

    // Dual-theme SVG export + Camo safety across presets
    const svgStem = path.join(dir, 'radial-export');
    const exp = runCli(['export-svg', 'canvas', radialExample, svgStem, '--theme', 'both', '--json'], dir);
    assert.equal(exp.status, 0, exp.stderr || exp.stdout);
    const expReceipt = JSON.parse(exp.stdout);
    assert.equal(expReceipt.ok, true);
    assert.equal(expReceipt.outputs.length, 2);
    for (const out of expReceipt.outputs) {
      assert.equal(out.camo.ok, true);
      assert.ok(fs.existsSync(out.path));
    }

    // Verify baking across all 8 presets × both themes stays Camo-safe
    const html = fs.readFileSync(outHtml, 'utf8');
    for (const preset of BAKE_PRESETS) {
      const presetReceipt = await exportSvgArtifacts({
        type: 'canvas',
        input: radialExample,
        output: path.join(dir, `preset-${preset}`),
        theme: 'both',
        preset,
        html,
      });
      assert.equal(presetReceipt.outputs.length, BAKE_THEMES.length);
      for (const entry of presetReceipt.outputs) {
        assert.equal(entry.camo.ok, true, `${preset}/${entry.theme} must be Camo-safe`);
      }
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('CLI and API explicitly reject unsupported canvas options, Excalidraw export, story, and draft', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-canvas-reject-'));
  try {
    const outHtml = path.join(dir, 'radial.html');
    const renderRes = runCli(['render', 'canvas', radialExample, outHtml], dir);
    assert.equal(renderRes.status, 0, renderRes.stderr);

    for (const args of [
      ['validate', 'canvas', radialExample, '--json', '--with-layout'],
      ['validate', 'canvas', radialExample, '--layout-json'],
      ['validate', 'canvas', radialExample, '--repo-root', root],
      ['render', 'canvas', radialExample, path.join(dir, 'r.html'), '--repo-root', root],
      ['deliver', 'canvas', radialExample, path.join(dir, 'd.html'), '--repo-root', root, '--json'],
      ['finalize', 'canvas', radialExample, path.join(dir, 'f.html'), '--repo-root', root, '--json'],
      ['export-svg', 'canvas', radialExample, path.join(dir, 's'), '--repo-root', root, '--json'],
      ['export-excalidraw', 'canvas', radialExample, path.join(dir, 'a.excalidraw'), '--json'],
      ['export-excalidraw', outHtml, path.join(dir, 'b.excalidraw'), '--json'],
      ['draft', 'canvas', '--repo-root', root, '--brief', 'test'],
    ]) {
      const res = runCli(args, dir);
      assert.notEqual(res.status, 0, `expected failure for: ${args.join(' ')}`);
    }

    // Programmatic Excalidraw rejections
    await assert.rejects(
      () => exportExcalidrawArtifact({ type: 'canvas', input: radialExample, output: path.join(dir, 'p1.excalidraw') }),
      /not supported/i,
    );
    await assert.rejects(
      () => exportExcalidrawArtifact({ input: outHtml, output: path.join(dir, 'p2.excalidraw') }),
      /not supported/i,
    );
    assert.throws(
      () => svgToExcalidraw(fs.readFileSync(outHtml, 'utf8')),
      /not supported/i,
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('MCP supports canvas validate/render/svgOutputPath and rejects layout, repoRoot, and Excalidraw', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-canvas-mcp-'));
  try {
    const server = createMcpServer({ cwd: dir });
    const callTool = async (name, args) => {
      const response = await server.handleMessage({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name, arguments: args },
      });
      return response.result;
    };

    const val = await callTool('archify_validate', { type: 'canvas', inputPath: radialExample });
    assert.equal(val.isError, undefined);
    assert.equal(JSON.parse(val.content[0].text).ok, true);

    const outHtml = path.join(dir, 'mcp-radial.html');
    const outSvg = path.join(dir, 'mcp-radial');
    const ren = await callTool('archify_render', {
      type: 'canvas',
      inputPath: radialExample,
      outputPath: outHtml,
      svgOutputPath: outSvg,
      theme: 'both',
    });
    assert.equal(ren.isError, undefined, ren.content?.[0]?.text);
    const renBody = JSON.parse(ren.content[0].text);
    assert.equal(renBody.ok, true);
    assert.equal(renBody.artifacts.svg.length, 2);

    const badLayout = await callTool('archify_validate', { type: 'canvas', inputPath: radialExample, withLayout: true });
    assert.equal(badLayout.isError, true);

    const badRepo = await callTool('archify_render', { type: 'canvas', inputPath: radialExample, outputPath: outHtml, repoRoot: root });
    assert.equal(badRepo.isError, true);

    const badExcalidraw = await callTool('archify_export_excalidraw', { inputPath: outHtml, outputPath: path.join(dir, 'x.excalidraw') });
    assert.equal(badExcalidraw.isError, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
