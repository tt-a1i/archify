import { rendererEnv, rendererContext } from '../shared/renderer-context.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkRenderOutputHtml } from '../../scripts/check-render-output.mjs';
import { loadDiagramWithBrandMarks, renderDiagramHtml, writeDiagram } from '../shared/cli.mjs';
import { recordDiagnostic, throwDiagnosticError, withIsolatedDiagnosticRecording } from '../shared/diagnostics.mjs';
import { compileWorkflow } from './workflow-compiler.mjs';
import { sameEntry } from '../shared/path-semantics.mjs';

export async function renderFile() {
  const runtime = rendererContext() ?? process;
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const { diagram: workflow, template, outPath, sourceEvidence } = await loadDiagramWithBrandMarks({
    rendererDir: __dirname,
    diagramType: 'workflow',
    defaultExample: 'agent-tool-call.workflow.json'
  });

  const artifact = {
    template, diagramType: 'workflow', meta: workflow.meta,
    cards: workflow.cards, sourceEvidence, diagram: workflow,
  };
  let compiled;
  try {
    compiled = withIsolatedDiagnosticRecording(() => compileWorkflow({
      workflow,
      embedded: rendererEnv().ARCHIFY_EMBEDDED_WORKFLOW === '1',
      qualityProfile: rendererEnv().ARCHIFY_QUALITY_PROFILE || workflow.meta?.quality_profile,
      sourceEvidence,
      verifyRenderedSvg(candidateSvg, { complete = false, diagram = workflow } = {}) {
        const checked = checkRenderOutputHtml(renderDiagramHtml({
          ...artifact, meta: diagram.meta, cards: diagram.cards, diagram, svg: candidateSvg,
        }));
        const { metrics, issues } = checked.composition;
        return checked.ok && (!complete || (issues.length === 0
          && metrics.desktopReadabilityIssues === 0 && metrics.viewportHeightIssues === 0));
      },
    }));
  } catch (error) {
    // The scope has restored the caller's recording. Keep a typed escape visible
    // alongside earlier failures without publishing abandoned compile attempts.
    if (Array.isArray(error?.archifyDiagnostics)) {
      for (const diagnostic of error.archifyDiagnostics) recordDiagnostic(diagnostic);
    }
    throw error;
  }

  const layoutJson = runtime.argv.includes('--layout-json');
  const layoutReport = () => ({ ok: compiled.ok, diagram_type: 'workflow', ...compiled.receipt });

  if (layoutJson) {
    runtime.stdout.write(`${JSON.stringify(layoutReport(), null, 2)}\n`);
    if (!compiled.ok) runtime.exitCode = 1;
  } else if (!compiled.ok) {
    throwDiagnosticError(compiled.error || 'Workflow compilation failed.', compiled.diagnostics);
  } else {
    const diagnostics = (compiled.receipt?.diagnostics ?? []).filter(({ severity }) => severity === 'warning');
    for (const diagnostic of diagnostics) recordDiagnostic(diagnostic);
    writeDiagram({
      ...artifact,
      outPath,
      svg: compiled.svg,
      layoutReport,
    });
    if (diagnostics.length && rendererEnv().ARCHIFY_DIAGNOSTIC_FORMAT === 'json') {
      runtime.stderr.write(`${JSON.stringify({ schemaVersion: 1, ok: true, source: 'renderer', diagnostics })}\n`);
    }
  }
}

if (sameEntry(process.argv[1], fileURLToPath(import.meta.url)).status === 'match') {
  await renderFile();
}
