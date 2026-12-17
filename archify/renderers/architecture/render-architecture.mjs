import { rendererContext, rendererEnv } from '../shared/renderer-context.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadDiagramWithBrandMarks, renderDiagramHtml, writeDiagram } from '../shared/cli.mjs';
import { rendererFailure, withIsolatedDiagnosticRecording } from '../shared/diagnostics.mjs';
import { sameEntry } from '../shared/path-semantics.mjs';
import { compileArchitecture } from './architecture-compiler.mjs';
import { validateWithRepairs } from './architecture-repairs.mjs';
import { checkRenderOutputHtml } from '../../scripts/check-render-output.mjs';
import { compositionCost, bestComposition } from '../shared/composition-choice.mjs';
import { DESKTOP_READABILITY_VIEWPORT } from '../shared/desktop-readability.mjs';
import { ARCHITECTURE_TEXT_FLOOR, readingFonts } from './architecture-reading.mjs';
import { automaticGeometry, layeredPlans } from './layered-placement.mjs';

// Inspect the same checked drawing for --layout-json and publication.
// A rejected proposal must never leak diagnostics into the fallback.
function chooseArchitecture(artifact) {
  const arch = artifact.diagram;
  if ((rendererEnv().ARCHIFY_QUALITY_PROFILE || arch.meta.quality_profile) !== 'showcase'
      || arch.components.length > 40 || arch.connections?.length > 64) return;
  const tiers = layeredPlans(arch);
  const candidates = [];
  let winner;
  function consider(strategy, options) {
    const row = { strategy };
    candidates.push(row);
    try {
      const diagnostics = [];
      const result = withIsolatedDiagnosticRecording(() => {
        const placement = options();
        if (!placement) return;
        const plan = compileArchitecture(arch, { discoverFixes: false, ...placement });
        if (!plan) return;
        plan.validateArchitecture();
        return { plan, svg: plan.renderSvg() };
      }, { diagnostics, capture: true });
      if (!result || diagnostics.length) {
        row.rejected = diagnostics[0]?.code ?? 'unavailable';
        return;
      }
      const checked = checkRenderOutputHtml(renderDiagramHtml({ ...artifact, svg: result.svg }));
      if (!checked.ok || checked.composition.issues.length) {
        row.rejected = checked.composition.issues[0]?.code ?? 'artifact';
        return;
      }
      Object.assign(row, compositionCost(result.svg, arch, checked.composition.metrics));
      if (!Number.isFinite(row.score)) row.rejected = 'invalid-cost';
      else if (!winner || bestComposition([winner.row, row]) === row) winner = { ...result, row };
    } catch (error) {
      if (!error.archifyDiagnostics?.length) throw error;
      row.rejected = error.archifyDiagnostics[0].code;
    }
  }
  function considerTiers(name, place) {
    consider(name, () => {
      const prepared = place();
      if (prepared) return { prepared };
    });
  }
  for (const [name, place] of tiers) considerTiers(name, place);
  // Only retry the winning rank order and card width. Compare at the same
  // detail-text floor and desktop height allowance used by readingFonts.
  const retry = winner && tiers.find(([name]) => name === winner.row.strategy)?.[2];
  if (retry) {
    const { viewBox } = winner.plan.buildLayoutReport();
    const scale = ARCHITECTURE_TEXT_FLOOR.detail / readingFonts(viewBox).detail;
    if (viewBox[1] * scale > DESKTOP_READABILITY_VIEWPORT.height - 160) {
      considerTiers(winner.row.strategy + '-tight', retry);
    }
  }
  if (!winner && automaticGeometry(arch) && (tiers.length || rendererEnv().ARCHIFY_AUTOMATIC_REFLOW === '1')) {
    const alternatives = ['ranked', 'alternate-axis', 'median-ranks', 'compact-layers', 'balanced-hub'];
    if (arch.boundaries?.length) alternatives.push('packed-frames');
    else if (arch.components.length > 3) alternatives.push('wrapped-ranks');
    if (arch.components.length >= 4 && arch.connections?.length && arch.connections.every(e => e.from !== e.to)) {
      alternatives.push('paired-banks', 'ordered-banks', 'compact-banks');
    }
    for (const placementStrategy of alternatives) consider(placementStrategy, () => ({
      placementStrategy, alternateAxis: placementStrategy === 'alternate-axis',
    }));
  }
  if (!winner) return;
  const encoded = encodeURIComponent(JSON.stringify({ strategy: winner.row.strategy, candidates }));
  return { plan: winner.plan, svg: winner.svg.replace('<svg ', '<svg data-layout-choice="' + encoded + '" ') };
}

export async function renderFile() {
  const runtime = rendererContext() ?? process;
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const layoutJsonMode = runtime.argv.includes('--layout-json');
  const cliArgs = runtime.argv.filter((arg) => arg !== '--layout-json');
  const { diagram: arch, template, outPath, sourceEvidence, sourceWarnings } = await loadDiagramWithBrandMarks({
    rendererDir: __dirname,
    diagramType: 'architecture',
    defaultExample: 'web-app.architecture.json',
    argv: cliArgs,
  });

  const artifact = { diagram: arch, template, diagramType: 'architecture', meta: arch.meta, cards: arch.cards, sourceEvidence };
  const choice = chooseArchitecture(artifact);
  const compiled = choice?.plan ?? compileArchitecture(arch);
  const { buildLayoutReport } = compiled;
  const validate = () => validateWithRepairs({
    arch, compiled, template, sourceEvidence, layoutJsonMode, compileArchitecture,
  });

  if (layoutJsonMode) {
    try {
      if (!choice) validate();
    } catch (error) {
      // A rejected layout is still useful repair evidence. Input/implementation
      // failures must retain their existing failure boundary, not partial geometry.
      if (!error.archifyDiagnostics?.length) throw error;
      runtime.stdout.write(JSON.stringify({
        ...buildLayoutReport(),
        ...rendererFailure(error),
        contract: 'archify-architecture-layout-v1',
      }, null, 2) + '\n');
      runtime.exitCode = 1;
    }
    if (!runtime.exitCode) runtime.stdout.write(JSON.stringify(buildLayoutReport(), null, 2) + '\n');
  } else {
    const svg = choice?.svg ?? validate();
    writeDiagram({ ...artifact, warnings: sourceWarnings, outPath, svg, layoutReport: buildLayoutReport });
  }
}

if (sameEntry(process.argv[1], fileURLToPath(import.meta.url)).status === 'match') {
  await renderFile();
}
