import { automaticChoice } from '../shared/composition-choice.mjs';
import { rendererEnv, rendererContext } from '../shared/renderer-context.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkRenderOutputHtml } from '../../scripts/check-render-output.mjs';
import { loadDiagramWithBrandMarks, renderDiagramHtml, writeDiagram } from '../shared/cli.mjs';
import { recordDiagnostic, rendererFailure } from '../shared/diagnostics.mjs';
import { layoutReportFromSvg } from '../shared/layout-report.mjs';
import { compileDataflow, compileStageCandidate } from './dataflow-compiler.mjs';
import { sameEntry } from '../shared/path-semantics.mjs';

export async function renderFile() {
  const runtime = rendererContext() ?? process;
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const { diagram: dataflow, template, outPath, sourceEvidence } = await loadDiagramWithBrandMarks({
    rendererDir: __dirname,
    diagramType: 'dataflow',
    defaultExample: 'product-analytics.dataflow.json',
  });

  const artifact = {
    template, diagramType: 'dataflow', meta: dataflow.meta,
    cards: dataflow.cards, sourceEvidence, diagram: dataflow,
  };
  const qualityProfile = rendererEnv().ARCHIFY_QUALITY_PROFILE || dataflow.meta?.quality_profile;
  const inspectLayout = runtime.argv.includes('--layout-json');
  let svg;
  try {
    const options = {
      dataflow,
      template,
      sourceEvidence,
      qualityProfile,
      inspectLayout,
      verifyRenderedSvg(candidateSvg, diagram, { complete = false, onViewportHeightIssue } = {}) {
        const checked = checkRenderOutputHtml(renderDiagramHtml({
          ...artifact, diagram, meta: diagram.meta, cards: diagram.cards, svg: candidateSvg,
        }));
        const { metrics, issues } = checked.composition;
        if (metrics.viewportHeightIssues > 0) onViewportHeightIssue?.();
        return checked.ok && (qualityProfile !== 'showcase' || metrics.viewportHeightIssues === 0)
          && (!complete || (metrics.desktopReadabilityIssues === 0 && issues.length === 0));
      },
    };
    const plans = [
      ['stages', () => compileStageCandidate(options)],
      ['compact-stages', () => compileStageCandidate(options, { gutter: 32, rowGap: 8 })],
      ['open-stages', () => compileStageCandidate(options, { gutter: 72, rowGap: 24 })],
    ];
    svg = (await automaticChoice(artifact, plans, () => ({ svg: compileDataflow(options) }))).svg;
  } catch (error) {
    for (const diagnostic of error?.archifyDiagnostics || []) recordDiagnostic(diagnostic);
    if (inspectLayout && error.measureRejectedLayout) {
      const rejected = error.measureRejectedLayout();
      const layout = layoutReportFromSvg(rejected.svg, 'dataflow');
      if (layout.nodes.length === dataflow.nodes.length && layout.edges.length === dataflow.flows.length) {
        const report = { ...layout, labels: rejected.labels, ...rendererFailure(error) };
        runtime.stdout.write(JSON.stringify(report, null, 2) + '\n');
        runtime.exitCode = 1;
        return;
      }
    }
    throw error;
  }
  if (inspectLayout) {
    runtime.stdout.write(JSON.stringify(layoutReportFromSvg(svg, 'dataflow'), null, 2) + '\n');
  } else {
    writeDiagram({ ...artifact, outPath, svg, layoutReport: () => layoutReportFromSvg(svg, 'dataflow') });
  }
}

if (sameEntry(process.argv[1], fileURLToPath(import.meta.url)).status === 'match') {
  await renderFile();
}
