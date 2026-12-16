import { rendererContext, rendererEnv } from '../shared/renderer-context.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadDiagram, writeDiagram } from '../shared/cli.mjs';
import { entityBox, connectionPath as relationshipPath } from '../shared/layout-report.mjs';
import { sameEntry } from '../shared/path-semantics.mjs';
import { createErdLayout } from './erd-layout.mjs';
import { createErdRouting } from './erd-routing.mjs';
import { createErdSvg } from './erd-svg.mjs';
import { createErdValidation } from './erd-validation.mjs';
import { MAX_GRID_BANDS, selectGridPlan, withoutEmptyVia } from './grid-placement.mjs';
import { foldDomains } from './domain-placement.mjs';
import { fanGrids } from './fan-grid.mjs';
import { hasAmbiguousRuns } from './branch-lanes.mjs';
import { inspectGridRoutes } from '../architecture/grid-crossings.mjs';
import { withDiagnosticRecordingSuppressed } from '../shared/diagnostics.mjs';
import { meetsDesktopReadabilityFloor } from '../shared/desktop-readability.mjs';

// Compare complete routed drawings. A failed probe must never replace
// the original layout or its diagnostic.
function preferFlowedDomains(tables, selected, compile) {
  if (selected.hasUnplacedDomains) {
    // A prime-sized domain may only fit as pairs with a spanning last
    // row. Require a clear drawing before replacing the failed grid.
    const cells = foldDomains(tables);
    if (!cells || cells.some(cell => cell.row >= MAX_GRID_BANDS)) return selected;
    const folded = compile(cells);
    folded.refineApproaches();
    return Number.isFinite(folded.routedGridCost()) ? folded : selected;
  }
  if (!tables.some(table => table.tag) || selected.canvas[1] <= selected.canvas[0]
      || !selected.automaticGridFits()) return selected;
  const cells = selected.cells.every(cell => cell.col === 0)
    ? foldDomains(tables, selected.cells) : selected.cells;
  if (!cells) return selected;

  const flowed = compile(cells);
  const distance = ([w, h]) => Math.abs(Math.log(w / h / 1.5));
  if (flowed.canvas[1] >= selected.canvas[1] || distance(flowed.canvas) >= distance(selected.canvas)) return selected;
  flowed.refineApproaches();
  if (!flowed.automaticGridFits() || flowed.gridConflicts() > selected.gridConflicts()) return selected;
  const crossings = candidate => inspectGridRoutes(candidate.plan, candidate.relationships)?.crossings;
  return crossings(flowed) <= crossings(selected) ? flowed : selected;
}

export function compileErd(er, { template, sourceEvidence, discoverFixes = true, fan, flow, cells = fan?.cells, foldLabels = false, transpose = false, stacked = false }) {
  if (!cells && !er.meta?.viewBox && Array.isArray(er.relationships)) {
    er = {
      ...er,
      relationships: er.relationships.map(edge =>
        [edge.fromSide, edge.toSide].every(side => !side || side === 'auto') ? withoutEmptyVia(edge) : edge),
    };
  }
  const layoutState = createErdLayout({ er, template, sourceEvidence, discoverFixes, cells, fan, flow, foldLabels, transpose, stacked });
  if (layoutState.placements) {
    let selected = selectGridPlan(layoutState.placements, placement =>
      compileErd(er, { template, sourceEvidence, discoverFixes, foldLabels, cells: placement }));
    selected.refineApproaches();
    selected = preferFlowedDomains(er.entities, selected, cells =>
      compileErd(er, { template, sourceEvidence, discoverFixes, foldLabels, cells, flow: true }));
    // A two-column fan can clear the hub without folding any labels or
    // stretching the whole domain into a single vertical stack.
    const alternatives = [...fanGrids(er.entities, selected.relationships, er.layout?.entityW)];
    if (alternatives.length && !Number.isFinite(selected.routedGridCost())) {
      let bestFan, bestCost = Infinity;
      for (const fan of alternatives) {
        const candidate = compileErd(er, { template, sourceEvidence, discoverFixes, foldLabels, fan });
        const cost = candidate.routedGridCost();
        if (cost < bestCost) {
          bestFan = candidate;
          bestCost = cost;
        }
      }
      if (bestFan) return bestFan;
    }
    const reflow = rendererEnv().ARCHIFY_AUTOMATIC_REFLOW === '1' && !selected.automaticGridFits();
    if (reflow && !foldLabels) {
      const retry = compileErd(er, { template, sourceEvidence, discoverFixes, foldLabels: true });
      if (retry.automaticGridFits() && !retry.gridConflicts()) return retry;
    }
    // A reciprocal pair can leave a short dogleg between unequal
    // headers. Change the grid orientation before routing it again.
    if (reflow && selected.relationships.some(e =>
        selected.relationships.some(r => r.from === e.to && r.to === e.from))) {
      for (const placement of layoutState.placements.slice(0, 6)) {
        const cells = placement.map(({ row, col }) => ({ row: col, col: row }));
        const retry = compileErd(er, { template, sourceEvidence, discoverFixes, cells, foldLabels, transpose: true });
        retry.refineApproaches();
        if (retry.automaticGridFits() && !retry.gridConflicts()
            && inspectGridRoutes(retry.plan, retry.relationships)?.crossings === 0) {
          return retry;
        }
      }
    }
    // Stacking requires placed endpoints and replaces individual table
    // widths with a common width. Never overwrite an authored width.
    // Keep each domain contiguous. Place the two busiest domains at
    // opposite ends so shared foreign keys can use opposite channels.
    if (reflow && foldLabels && er.entities.length <= MAX_GRID_BANDS && er.layout?.entityW === undefined
        && er.entities.every(t => t.width === undefined)
        && selected.relationships.every(e => e.from !== e.to && er.entities.some(t => t.id === e.from)
          && er.entities.some(t => t.id === e.to))) {
      const groups = new Map();
      for (const table of er.entities) {
        const key = table.tag || table;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(table);
      }
      const degree = group => selected.relationships.filter(e =>
        group.some(t => t.id === e.from || t.id === e.to)).length;
      const ordered = [...groups.values()].sort((a, b) => degree(b) - degree(a));
      if (ordered.length > 1) ordered.push(...ordered.splice(1, 1));
      // Two hubs can also share a domain. Reverse the interior domain
      // order or the tables within domains to find a clear route.
      // Within the interior, try keeping chains of foreign keys adjacent.
      const middle = ordered.slice(1, -1);
      const linked = (a, b) => selected.relationships.some(e => a.some(t => t.id === e.from) && b.some(t => t.id === e.to)
        || a.some(t => t.id === e.to) && b.some(t => t.id === e.from));
      const chain = [];
      const rest = [...middle];
      while (rest.length) {
        const next = chain.length ? rest.findIndex(group => linked(chain.at(-1), group)) : 0;
        chain.push(...rest.splice(Math.max(next, 0), 1));
      }
      const seen = new Set();
      let bestStack, cost = Infinity;
      for (const interior of [middle, chain, [...middle].reverse()]) {
        const order = ordered.length < 2 ? ordered : [ordered[0], ...interior, ordered.at(-1)];
        for (const reverse of [false, true]) {
          const tables = order.flatMap(group => reverse ? [...group].reverse() : group);
          const cells = er.entities.map(table => ({ row: tables.indexOf(table), col: 0 }));
          const key = cells.map(cell => cell.row).join(',');
          if (seen.has(key)) continue;
          seen.add(key);
          const retry = compileErd(er, { template, sourceEvidence, discoverFixes, cells, foldLabels, stacked: true });
          const candidate = retry.routedGridCost();
          if (candidate < cost) {
            bestStack = retry;
            cost = candidate;
          }
        }
        if (bestStack) return bestStack;
      }
    }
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
  relationshipPlan = routingState.buildRelationshipPlan(scene, fan?.reservedSides);
  return {
    cells, canvas: viewBox, hasUnplacedDomains: layoutState.unlabelableDomains.length > 0,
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
    routedGridCost() {
      if (!this.automaticGridFits() || hasAmbiguousRuns(relationshipPlan, relationships, layoutState.markerStyleOf)
          || !validationState.sceneGeometryConflicts(relationshipPlan, scene, true).next().done) return Infinity;
      const routes = inspectGridRoutes(relationshipPlan, relationships);
      // Include crossings between links sharing an endpoint. Among
      // clear candidates minimize canvas height plus mean route length.
      return routes?.crossings === 0 ? viewBox[1] + routes.length / Math.max(1, relationships.length) : Infinity;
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
  const { diagram, template, outPath, sourceEvidence, sourceWarnings } = loadDiagram({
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
      warnings: sourceWarnings,
      outPath,
      template,
      diagramType: 'erd',
      meta: diagram.meta,
      svg: renderSvg(),
      cards: diagram.cards,
      sourceEvidence,
      diagram,
      layoutReport: buildLayoutReport,
    });
  }
}

if (sameEntry(process.argv[1], fileURLToPath(import.meta.url)).status === 'match') {
  await renderFile();
}
