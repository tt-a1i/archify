import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkRenderOutputHtml } from '../../scripts/check-render-output.mjs';
import { loadDiagramWithBrandMarks, renderDiagramHtml, writeDiagram } from '../shared/cli.mjs';
import { recordDiagnostic } from '../shared/diagnostics.mjs';
import { layoutReportFromSvg } from '../shared/layout-report.mjs';
import { compileDataflow } from './dataflow-compiler.mjs';
import { sameEntry } from '../shared/path-semantics.mjs';

if (sameEntry(process.argv[1], fileURLToPath(import.meta.url)).status === 'match') {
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
  const qualityProfile = process.env.ARCHIFY_QUALITY_PROFILE || dataflow.meta?.quality_profile;
  let svg;
  try {
    svg = compileDataflow({
      dataflow,
      template,
      sourceEvidence,
      qualityProfile,
      verifyRenderedSvg(candidateSvg, diagram, { complete = false, onViewportHeightIssue } = {}) {
        const checked = checkRenderOutputHtml(renderDiagramHtml({
          ...artifact, diagram, meta: diagram.meta, cards: diagram.cards, svg: candidateSvg,
        }));
        const { metrics, issues } = checked.composition;
        if (metrics.viewportHeightIssues > 0) onViewportHeightIssue?.();
        return checked.ok && (qualityProfile !== 'showcase' || metrics.viewportHeightIssues === 0)
          && (!complete || (metrics.desktopReadabilityIssues === 0 && issues.length === 0));
      },
    });
  } catch (error) {
    for (const diagnostic of error?.archifyDiagnostics || []) recordDiagnostic(diagnostic);
    throw error;
  }
  if (process.argv.includes('--layout-json')) {
    console.log(JSON.stringify(layoutReportFromSvg(svg, 'dataflow'), null, 2));
  } else {
    writeDiagram({ ...artifact, outPath, svg, layoutReport: () => layoutReportFromSvg(svg, 'dataflow') });
  }
}
