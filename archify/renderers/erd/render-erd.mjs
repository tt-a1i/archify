import { rendererContext } from '../shared/renderer-context.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadDiagram, writeDiagram } from '../shared/cli.mjs';
import { entityBox, connectionPath as relationshipPath } from '../shared/layout-report.mjs';
import { sameEntry } from '../shared/path-semantics.mjs';
import { createErdLayout } from './erd-layout.mjs';
import { createErdRouting } from './erd-routing.mjs';
import { createErdSvg } from './erd-svg.mjs';
import { createErdValidation } from './erd-validation.mjs';
import { selectGridPlan } from './grid-placement.mjs';
import { withDiagnosticRecordingSuppressed } from '../shared/diagnostics.mjs';
import { meetsDesktopReadabilityFloor } from '../shared/desktop-readability.mjs';

function compileErd(er, { template, sourceEvidence, discoverFixes = true, cells }) {
  const layoutState = createErdLayout({ er, template, sourceEvidence, discoverFixes, cells });
  if (layoutState.placements) {
    const selected = selectGridPlan(layoutState.placements, placement =>
      compileErd(er, { template, sourceEvidence, discoverFixes, cells: placement }));
    selected.refineApproaches();
    return selected;
  }
  const { scene, viewBox, layout, entities, relationships, cardinalityOf } = layoutState;
  let routingState;
  let svgState;
  let validationState;
  let relationshipPlan;
  routingState = createErdRouting({
    er, layoutState, automaticCells: Boolean(cells),
    getValidation: () => validationState,
    getSvg: () => svgState,
    getRelationshipPlan: () => relationshipPlan,
  });
  svgState = createErdSvg({
    er, discoverFixes, layoutState,
    getRouting: () => routingState,
    getValidation: () => validationState,
    getRelationshipPlan: () => relationshipPlan,
  });
  validationState = createErdValidation({
    er, template, sourceEvidence, discoverFixes, layoutState, routingState, svgState,
    getRelationshipPlan: () => relationshipPlan,
    compileErd,
  });
  relationshipPlan = routingState.buildRelationshipPlan(scene);
  return {
    get plan() { return relationshipPlan; },
    refineApproaches() {
      relationshipPlan = routingState.separateCrossedBranches(relationshipPlan, scene);
    },
    relationships,
    automaticGridFits() {
      return relationships.every(validationState.renderableRelationship)
        && meetsDesktopReadabilityFloor(viewBox, layoutState.minimumErSourceTextPx(scene), layoutState.readerMinimumTextPx)
        && withDiagnosticRecordingSuppressed(() => validationState.validateEr(relationshipPlan, scene, {
          probe: true, rejectCrossings: layoutState.showcaseQuality,
        }));
    },
    gridConflicts() {
      // Include glyphs, domain headings and the legend in the tie-break.
      // Visible crossings are already ranked by selectGridPlan.
      return [...validationState.sceneGeometryConflicts(relationshipPlan, scene, false)].length;
    },
    validate: () => validationState.validateEr(relationshipPlan, scene),
    repairSceneFits: validationState.repairSceneFits,
    buildLayoutReport() {
      const { pathFor, resolvedLabelPoints } = relationshipPlan;
      return {
        ok: true,
        diagram_type: 'erd',
        viewBox,
        layout,
        entities: [...entities.values()].map(entityBox),
        relationships: relationships
          .filter(validationState.renderableRelationship)
          .map((relationship) => ({
            ...relationshipPath(relationship, pathFor(relationship), relationship.labelAt || resolvedLabelPoints.get(relationship)),
            fromCardinality: cardinalityOf(relationship, 'from'),
            toCardinality: cardinalityOf(relationship, 'to'),
          })),
      };
    },
    renderSvg: svgState.renderSvg,
  };
}

export async function renderFile() {
  const runtime = rendererContext() ?? process;
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const layoutJsonMode = runtime.argv.includes('--layout-json');
  const cliArgs = runtime.argv.filter((arg) => arg !== '--layout-json');
  const { diagram, template, outPath, sourceEvidence } = loadDiagram({
    rendererDir: __dirname,
    diagramType: 'erd',
    defaultExample: 'orders.erd.json',
    argv: cliArgs,
  });

  const { validate, buildLayoutReport, renderSvg } = compileErd(diagram, { template, sourceEvidence });
  validate();
  if (layoutJsonMode) {
    // No process.exit() here: let the write drain first, since exit would
    // discard the part of the report still buffered for a pipe.
    runtime.stdout.write(`${JSON.stringify(buildLayoutReport(), null, 2)}\n`);
  } else {
    writeDiagram({
      outPath,
      template,
      diagramType: 'erd',
      meta: diagram.meta,
      svg: renderSvg(),
      cards: diagram.cards,
      sourceEvidence,
      layoutReport: buildLayoutReport,
    });
  }
}

if (sameEntry(process.argv[1], fileURLToPath(import.meta.url)).status === 'match') {
  await renderFile();
}
