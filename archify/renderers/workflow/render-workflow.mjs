import { automaticChoice } from '../shared/composition-choice.mjs';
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
    const options = {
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
    };
    const plans = [];
    let rescue;
    if (workflow.schema_version === 2) {
      const trial = layoutFeedback => compileWorkflow({ ...options, twoDimensional: true, layoutFeedback });
      const ids = new Set(workflow.nodes.map(n => n.id));
      if (workflow.edges?.length && workflow.edges.every(e => ids.has(e.from) && ids.has(e.to))) {
        rescue = () => withIsolatedDiagnosticRecording(() => trial({ rescue: true, allowCrossovers: true }));
      }
      plans.push(['ranked-lanes', () => trial({})]);
      const hasSpine = workflow.mainPath?.length > 1;
      if (hasSpine) {
        for (const spinePitch of [48, 24]) {
          plans.push(['stepped-ranks-' + spinePitch, () => trial({ spinePitch, balanceMargins: true })]);
        }
      }
      if (!workflow.groups?.length && !workflow.phases?.length) {
        for (const wrap of [3, 4]) plans.push(['lanes-' + wrap, () => trial({ wrap })]);
        if (workflow.edges?.length && workflow.edges.every(e => e.from !== e.to)) {
          for (const grid of ['bands', 'columns', 'serpentine', 'balanced', 'directions', 'staggered', 'compact']) {
            if (grid === 'directions' && (workflow.lanes.length < 2 || workflow.lanes.length > 9)) continue;
            if (grid === 'columns' && (workflow.lanes.length < 2 || workflow.lanes.length > 5)) continue;
            plans.push(['lane-' + grid, () => trial({ grid, balanceMargins: true, allowCrossovers: true })]);
          }
          plans.push(['single-column-rescue', () => trial({ channels: true, allowCrossovers: true })]);
          if (hasSpine) plans.push(['stepped-rail', () => trial({ channels: true, stepped: true, allowCrossovers: true })]);
          plans.push(['split-lanes', () => trial({ paired: true, balanceMargins: true, channels: true, allowCrossovers: true })]);
        }
      } else {
        plans.push(['balanced-lanes', () => trial({ balanceMargins: true })]);
      }
    }
    compiled = await automaticChoice(artifact, plans, () => withIsolatedDiagnosticRecording(() => compileWorkflow(options)), rescue);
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
