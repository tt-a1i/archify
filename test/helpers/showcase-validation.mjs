import assert from 'node:assert/strict';
import { runFast } from './cli.mjs';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseFragment } from 'parse5';
import { arrowheadForPath, fixedArrowheadScales, maskCoversArrowhead } from '../../archify/renderers/shared/arrowhead.mjs';
import { loadDiagram, renderDiagramHtml } from '../../archify/renderers/shared/cli.mjs';
import { withIsolatedDiagnosticRecording } from '../../archify/renderers/shared/diagnostics.mjs';
import { localeDiagnostics, withScopedLocale } from '../../archify/renderers/shared/i18n.mjs';
import { analyzeSvgPath } from '../../archify/renderers/shared/svg-path-analysis.mjs';
import { createScratchDirectory } from './scratch-directory.mjs';
import { checkRenderOutputHtml } from '../../archify/scripts/check-render-output.mjs';

const cli = fileURLToPath(new URL('../../archify/bin/archify.mjs', import.meta.url));

export function validateWithCli(type, input, directory, quality) {
  const result = spawnSync(process.execPath,
    [cli, 'validate', type, input, '--quality', quality, '--json'],
    { cwd: directory, encoding: 'utf8' });
  return validationReceipt(result);
}

function validationReceipt(result) {
  assert.ifError(result.error);
  assert.ok(result.stdout, result.stderr);
  const receipt = JSON.parse(result.stdout);
  assert.equal(result.status, receipt.ok ? 0 : 1, JSON.stringify(receipt));
  return receipt;
}

export function showcase(t, type, validateInput = validateWithCli) {
  const directory = typeof t?.after === 'function'
    ? fs.mkdtempSync(path.join(os.tmpdir(), 'archify-showcase-'))
    : createScratchDirectory(path.join(os.tmpdir(), 'archify-showcase-'));
  if (typeof t?.after === 'function') t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const input = path.join(directory, 'input.json');
  return (diagram, quality = 'showcase') => {
    const meta = { title: 'Diagnostic repair', output: 'diagram.html', ...diagram.meta };
    fs.writeFileSync(input, JSON.stringify({
      schema_version: type === 'lifecycle' ? 3 : 1,
      diagram_type: type,
      ...diagram,
      meta,
    }));
    return validateInput(type, input, directory, quality, meta);
  };
}

export async function validateWithCliInProcess(type, input, cwd, quality) {
  const result = await runFast(['validate', type, input, '--quality', quality, '--json'], { cwd });
  return validationReceipt(result);
}

export function fastShowcase(t, type) {
  return showcase(t, type, validateWithCliInProcess);
}

export function axisShowcase(t, type, rendererPath, compile) {
  return showcase(t, type, (diagramType, input, cwd, quality, meta) => (
    withScopedLocale(meta.locale, () => withIsolatedDiagnosticRecording(() => {
      try {
        const { diagram, template, sourceEvidence } = loadDiagram({
          rendererDir: path.dirname(rendererPath),
          diagramType,
          argv: [process.execPath, rendererPath, input, path.join(cwd, 'candidate.html')],
          cwd,
          installProcessBoundary: false,
          qualityProfile: quality,
        });
        const compiled = compile(diagram, { template, sourceEvidence, qualityProfile: quality });
        const html = renderDiagramHtml({
          template, sourceEvidence, diagramType, meta: diagram.meta, cards: diagram.cards, diagram, svg: compiled.renderSvg(),
        });
        const checked = checkRenderOutputHtml(html);
        if (!checked.ok) return validateWithCli(diagramType, input, cwd, quality);
        const diagnostics = localeDiagnostics(diagramType, meta);
        return {
          ok: true,
          checks: checked.checks,
          composition: checked.composition,
          ...(diagnostics.length ? { diagnostics } : {}),
        };
      } catch (error) {
        if (!error.archifyDiagnostics?.length) throw error;
        return { ok: false, error: error.message, diagnostics: error.archifyDiagnostics };
      }
    }, { capture: true }))
  ));
}

export function failedDiagnostic(receipt, code) {
  assert.equal(receipt.ok, false);
  const diagnostic = receipt.diagnostics.find((d) => d.code === code);
  assert.ok(diagnostic, JSON.stringify(receipt.diagnostics));
  return diagnostic;
}

// Check rendered repair geometry independently of the artifact checker's diagram-type scope.
export function renderedArrowheadMasks(svg) {
  const scales = fixedArrowheadScales(svg);
  const labels = [];
  const arrows = [];
  const nodes = [parseFragment(svg)];
  const attrs = node => Object.fromEntries(node.attrs.map(({ name, value }) => [name, value]));
  for (const node of nodes) {
    nodes.push(...(node.childNodes || []));
    if (node.tagName !== 'g' && node.tagName !== 'path') continue;
    const attributes = attrs(node);
    const key = attributes['data-edge-key'];
    if (key === undefined) continue;
    if (node.tagName === 'path') {
      const markerId = attributes['marker-end']?.match(/^url\(#([^)]*)\)$/)?.[1];
      if (!markerId) continue;
      const parsed = analyzeSvgPath(attributes.d);
      assert.ok(parsed.ok, attributes.d);
      const scale = scales.get(markerId) ?? Number(attributes['stroke-width']);
      arrows.push({ key, marker: arrowheadForPath(parsed.subpaths.at(-1)?.commands, scale) });
    } else if (attributes['data-edge-label']) {
      const mask = node.childNodes.find(child => child.tagName === 'rect' && attrs(child).class?.split(/\s+/).includes('c-mask'));
      assert.ok(mask, `expected a rendered mask for edge ${key}`);
      const box = attrs(mask);
      const rect = { x: Number(box.x), y: Number(box.y), width: Number(box.width), height: Number(box.height) };
      labels.push({ key, rect });
    }
  }
  return labels.flatMap(label => arrows.filter(({ marker }) => maskCoversArrowhead(label.rect, marker))
    .map(arrow => [label.key, arrow.key]));
}

export function suggestedAxisWidth(diagnostic) {
  const width = diagnostic.supportedFixes.join(' ').match(/Set \/layout\/width to (\d+)/)?.[1];
  assert.ok(width, JSON.stringify(diagnostic));
  return Number(width);
}
