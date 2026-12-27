import { chooseWorkflow } from './workflow-choice.mjs';
import { alignedExitColumns } from './lane-channels.mjs';
import { canFoldWorkflow, unpinnedWorkflowEdges } from './semantic-placement.mjs';
import { rendererEnv, rendererContext } from '../shared/renderer-context.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkRenderOutputHtml } from '../../scripts/check-render-output.mjs';
import { loadDiagramWithBrandMarks, renderDiagramHtml, writeDiagram } from '../shared/cli.mjs';
import { installRendererDiagnosticBoundary, recordDiagnostic, throwDiagnosticError, withIsolatedDiagnosticRecording } from '../shared/diagnostics.mjs';
import { layoutReportToV2, normalizeLayoutFormat, parseLayoutFormatArg } from '../shared/layout-report.mjs';
import { compileWorkflow } from './workflow-compiler.mjs';
import { exceptionLaneAdvisories } from './workflow-validation.mjs';
import { sameEntry } from '../shared/path-semantics.mjs';

function stripLayoutFormatArgs(argv) {
  const cleaned = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--layout-format') {
      i += 1;
      continue;
    }
    if (typeof arg === 'string' && arg.startsWith('--layout-format=')) continue;
    cleaned.push(arg);
  }
  return cleaned;
}

export async function renderFile() {
  if (!rendererContext()) installRendererDiagnosticBoundary();
  const runtime = rendererContext() ?? process;
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const layoutJson = runtime.argv.includes('--layout-json');
  const argvLayoutFormat = parseLayoutFormatArg(runtime.argv);
  const rawEnvLayoutFormat = rendererEnv()?.ARCHIFY_LAYOUT_FORMAT;
  const envLayoutFormat = rawEnvLayoutFormat !== undefined
    ? normalizeLayoutFormat(rawEnvLayoutFormat, 'ARCHIFY_LAYOUT_FORMAT')
    : undefined;
  const layoutFormat = argvLayoutFormat ?? envLayoutFormat ?? 'v1';
  const cliArgs = stripLayoutFormatArgs(runtime.argv.filter((arg) => arg !== '--layout-json'));
  const { diagram: workflow, template, outPath, sourceEvidence, sourceWarnings } = await loadDiagramWithBrandMarks({
    rendererDir: __dirname,
    diagramType: 'workflow',
    defaultExample: 'agent-tool-call.workflow.json',
    argv: cliArgs,
  });

  const artifact = {
    template, diagramType: 'workflow', meta: workflow.meta,
    cards: workflow.cards, sourceEvidence, diagram: workflow,
  };
  let compiled;
  try {
    const options = {
      workflow,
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
    const withinBudget = workflow.nodes.length <= 40 && workflow.edges.length <= 64;
    let rescue;
    if (options.qualityProfile === 'showcase' && canFoldWorkflow(workflow)
        && (workflow.layout?.mode === 'auto' || rendererEnv().ARCHIFY_AUTOMATIC_REFLOW === '1')) {
      const trial = layoutFeedback => compileWorkflow({ ...options, twoDimensional: true, layoutFeedback });
      if (workflow.edges.length) rescue = () => trial({ rescue: true });
      plans.push(['ranked-lanes', () => trial({})]);
      if (workflow.layout?.mode === 'auto' && workflow.lanes.length > 1 && !workflow.groups?.length) {
        plans.push(['aligned-handoffs', () => trial({ alignHandoffs: true, balanceMargins: true })]);
      }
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
            plans.push(['lane-' + grid, () => trial({ grid, balanceMargins: true })]);
          }
          plans.push(['single-column-rescue', () => trial({ channels: true })]);
          if (hasSpine) plans.push(['stepped-rail', () => trial({ channels: true, stepped: true })]);
          plans.push(['split-lanes', () => trial({ paired: true, balanceMargins: true, channels: true })]);
          const exitColumns = withinBudget && alignedExitColumns(workflow);
          if (exitColumns) plans.push(['aligned-exits', () => trial({ grid: 'bands', exitColumns, balanceMargins: true })]);
        }
      } else {
        plans.push(['balanced-lanes', () => trial({ balanceMargins: true })]);
        if (workflow.layout?.mode === 'auto' && workflow.phases?.length && !workflow.groups?.length
            && !workflow.meta?.viewBox && workflow.edges.length && unpinnedWorkflowEdges(workflow.edges)
            && workflow.edges.every(edge => edge.from !== edge.to)) {
          plans.push(['folded-phases', () => trial({ grid: 'phases', balanceMargins: true })]);
        }
      }
    }
    if (!withinBudget) plans.length = 0;
    // Once the chooser has checked the rail, fallback is only for native
    // routing and its diagnostics. Never rebuild a rejected rail unchecked.
    const fallback = () => withIsolatedDiagnosticRecording(() =>
      compileWorkflow({ ...options, nativeOnly: Boolean(rescue) }));
    compiled = chooseWorkflow(artifact, plans, fallback, rescue);
    // Authoring advice must not disqualify a valid layout during selection.
    if (compiled.ok && options.qualityProfile === 'showcase') {
      compiled.receipt.diagnostics.push(...exceptionLaneAdvisories(workflow));
    }
  } catch (error) {
    // The scope has restored the caller's recording. Keep a typed escape visible
    // alongside earlier failures without publishing abandoned compile attempts.
    if (Array.isArray(error?.archifyDiagnostics)) {
      for (const diagnostic of error.archifyDiagnostics) recordDiagnostic(diagnostic);
    }
    throw error;
  }

  const layoutReport = () => {
    const base = { ok: compiled.ok, diagram_type: 'workflow', ...compiled.receipt };
    return layoutFormat === 'v2' ? layoutReportToV2(base) : base;
  };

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
      warnings: [...sourceWarnings, ...diagnostics],
      layoutReport,
    });
  }
}

if (sameEntry(process.argv[1], fileURLToPath(import.meta.url)).status === 'match') {
  await renderFile();
}
