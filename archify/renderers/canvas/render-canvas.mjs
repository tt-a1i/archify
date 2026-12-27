#!/usr/bin/env node

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadDiagram, writeDiagram } from '../shared/cli.mjs';
import { throwDiagnosticError } from '../shared/diagnostics.mjs';
import { sameEntry } from '../shared/path-semantics.mjs';
import { rendererEnv, rendererContext } from '../shared/renderer-context.mjs';
import { sanitizeCanvasSvg } from './sanitize.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export function render(diagram, { qualityProfile } = {}) {
  const sanitized = sanitizeCanvasSvg(diagram.svg, {
    meta: diagram.meta,
    qualityProfile,
  });
  return sanitized;
}

export function renderFile() {
  const argv = rendererContext()?.argv ?? process.argv;
  if (argv.includes('--layout-json')) {
    const message = 'canvas does not support --layout-json; geometry is authored directly in SVG.';
    throwDiagnosticError(message, [{
      code: 'cli/unsupported-option',
      severity: 'error',
      message,
      subject: { diagramType: 'canvas', option: '--layout-json' },
      supportedFixes: ['run validate canvas <input.json> --json without --layout-json'],
    }]);
  }
  if (rendererEnv().ARCHIFY_REPO_ROOT) {
    const message = 'canvas does not support --repo-root repository source evidence verification.';
    throwDiagnosticError(message, [{
      code: 'cli/unsupported-option',
      severity: 'error',
      message,
      subject: { diagramType: 'canvas', option: '--repo-root' },
      supportedFixes: ['remove --repo-root for canvas, or use a native diagram type for repository evidence'],
    }]);
  }
  const { diagram, template, outPath } = loadDiagram({
    rendererDir: __dirname,
    diagramType: 'canvas',
    defaultExample: 'radial.canvas.json',
  });
  const { svg, sourceMap } = render(diagram);
  writeDiagram({
    template,
    outPath,
    diagramType: 'canvas',
    meta: diagram.meta,
    svg,
    cards: diagram.cards,
    diagram,
    canvasSourceMap: sourceMap,
  });
}

if (sameEntry(process.argv[1], fileURLToPath(import.meta.url)).status === 'match') {
  renderFile();
}
