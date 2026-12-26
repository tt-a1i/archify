import { rendererContext, rendererEnv } from '../shared/renderer-context.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareDiagramBrandMarks } from '../shared/brand-marks.mjs';
import { validateDiagramInput, diagramTemplate, loadDiagramWithBrandMarks, renderDiagramHtml, writeDiagram } from '../shared/cli.mjs';
import { installRendererDiagnosticBoundary, rendererFailure, withIsolatedDiagnosticRecording } from '../shared/diagnostics.mjs';
import { sameEntry } from '../shared/path-semantics.mjs';
import { compileArchitecture } from './architecture-compiler.mjs';
import { architectureRouteAdvisories } from './architecture-validation.mjs';
import { validateWithRepairs } from './architecture-repairs.mjs';
import { parseLayoutFormatArg } from '../shared/layout-report.mjs';
import { checkRenderOutputHtml } from '../../scripts/check-render-output.mjs';
import { compositionCost, bestComposition } from '../shared/composition-choice.mjs';
import { ARCHITECTURE_TEXT_FLOOR, readingArea, readingFonts } from './architecture-reading.mjs';
import { automaticGeometry, layeredPlans } from './layered-placement.mjs';

function exceedsReadingHeight(viewBox) {
  const scale = ARCHITECTURE_TEXT_FLOOR.detail / readingFonts(viewBox).detail;
  return viewBox[1] * scale > readingArea.height;
}

const checkArchitecture = (artifact, svg) => checkRenderOutputHtml(renderDiagramHtml({ ...artifact, svg }));

// A downward fan may spread either way. A horizontal step against the
// highlighted path, or a bypass around a card on it, interrupts reading.
function mainPathCost({ boxes, routes }) {
  let penalty = 0, advance = 0;
  const upward = [];
  for (const { relation, points } of routes) {
    if (relation.variant !== 'emphasis') continue;
    const a = boxes.get(relation.from), b = boxes.get(relation.to);
    advance += b.cx - a.cx;
    if (a.cy === b.cy && a.cx > b.cx) penalty += 2;
    if (a.cx === b.cx && a.cy > b.cy) upward.push(relation);
    penalty += 3 * Math.max(0, points.length - 4);
  }
  // A side input can climb into a merge. Two steps straight up from
  // a source through its own first stage invert the entry itself.
  if (upward.some(({ from, to }) => upward.some(next => next.from === to)
      && !routes.some(({ relation: e }) => e.to === from || (e.to === to && e.from !== from)))) penalty += 6;
  return Math.max(penalty, advance < 0 ? 2 : 0);
}

function architectureCost(arch, { svg, plan, checked }) {
  const cost = compositionCost(svg, arch, checked.composition.metrics);
  const pathCost = mainPathCost(plan.composition);
  cost.score += pathCost;
  return { cost, pathCost };
}

function needsLandscape({ plan, row, pathCost }) {
  const { viewBox, boxes } = plan.composition;
  const [width, height] = viewBox;
  // Reserve the reader controls on an 820px-tall laptop display.
  if (row.crossings || pathCost || plan.legendRows > 1 || exceedsReadingHeight(viewBox)
      || (height > 820 - 160 && width < 0.85 * height)) return true;
  // A short frame can strand the remaining cards in two long side
  // columns. Check for a hollow middle only if both stacks are present.
  const cards = [...boxes.values()];
  const xs = cards.map(c => c.cx), ys = cards.map(c => c.cy);
  const left = Math.min(...xs), right = Math.max(...xs), top = Math.min(...ys), bottom = Math.max(...ys);
  if ([left, right].some(x => xs.filter(cx => cx === x).length < 3)) return false;
  const inner = cards.filter(c => c.cx > left && c.cx < right);
  return inner.length > 0 && inner.every(c => Math.abs(c.cy - (top + bottom) / 2) > (bottom - top) / 6);
}

// Inspect the same checked drawing for --layout-json and publication.
// A rejected proposal must never leak diagnostics into the fallback.
function chooseArchitecture(artifact) {
  const arch = artifact.diagram;
  if ((rendererEnv().ARCHIFY_QUALITY_PROFILE || arch.meta.quality_profile) !== 'showcase'
      || arch.components.length > 40 || arch.connections?.length > 64) return;
  const tiers = layeredPlans(arch);
  const candidates = [];
  const placementCache = new Map();
  let winner;
  function consider(strategy, options) {
    const row = { strategy };
    candidates.push(row);
    const placementMemo = { cache: placementCache, key: null, hit: false };
    try {
      const diagnostics = [];
      const result = withIsolatedDiagnosticRecording(() => {
        const placement = options();
        if (!placement) return;
        const plan = compileArchitecture(arch, { discoverFixes: false, ...placement, placementMemo });
        if (!plan) return;
        plan.validateArchitecture();
        return { plan, svg: plan.renderSvg() };
      }, { diagnostics, capture: true });
      if (placementMemo.hit) {
        const cached = placementCache.get(placementMemo.key);
        if (cached.rowFields) Object.assign(row, cached.rowFields);
        if (cached.rejected) row.rejected = cached.rejected;
        return;
      }
      if (!result || diagnostics.length) {
        row.rejected = diagnostics[0]?.code ?? 'unavailable';
        if (placementMemo.key) placementCache.set(placementMemo.key, { rejected: row.rejected });
        return;
      }
      const checked = checkArchitecture(artifact, result.svg);
      if (!checked.ok || checked.composition.issues.length) {
        row.rejected = checked.composition.issues[0]?.code ?? 'artifact';
        if (placementMemo.key) placementCache.set(placementMemo.key, { rejected: row.rejected });
        return;
      }
      const { cost: rowFields, pathCost } = architectureCost(arch, { ...result, checked });
      Object.assign(row, rowFields);
      if (!Number.isFinite(row.score)) {
        row.rejected = 'invalid-cost';
        if (placementMemo.key) placementCache.set(placementMemo.key, { rowFields, rejected: row.rejected });
      } else {
        // bestComposition uses strict improvement, so a duplicate successful
        // placement with identical rowFields can never replace the earlier winner.
        if (placementMemo.key) placementCache.set(placementMemo.key, { rowFields });
        if (!winner || bestComposition([winner.row, row]) === row) winner = { ...result, row, pathCost, checked };
      }
    } catch (error) {
      if (!error.archifyDiagnostics?.length) throw error;
      row.rejected = error.archifyDiagnostics[0].code;
      if (placementMemo.key) placementCache.set(placementMemo.key, { rejected: row.rejected });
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
  if (retry && exceedsReadingHeight(winner.plan.composition.viewBox)) {
    considerTiers(winner.row.strategy + '-tight', retry);
  }
  const automatic = automaticGeometry(arch);
  if (!winner && automatic && (tiers.length || rendererEnv().ARCHIFY_AUTOMATIC_REFLOW === '1')) {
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
  // Trees can miss the dense tier planner entirely. Compare their actual
  // automatic drawing with the same validated, routed proposals as a DAG.
  if (!winner && !tiers.length && automatic
      && arch.components.length >= 5 && arch.connections?.length >= arch.components.length - 1) {
    consider('automatic', () => ({}));
  }
  if (winner && automatic && needsLandscape(winner)) {
    for (const [name, place, tight] of layeredPlans(arch, { landscape: true })) {
      considerTiers(name, place);
      // A fourth row of tall cards can overflow even after transposing.
      if (tight && exceedsReadingHeight(winner.plan.composition.viewBox)) considerTiers(name + '-tight', tight);
    }
  }
  if (winner) return { ...winner, candidates };
}

export function tryFrameChannel(artifact, plan, baselineSvg, checked) {
  const arch = artifact.diagram;
  if ((rendererEnv().ARCHIFY_QUALITY_PROFILE || arch.meta.quality_profile) !== 'showcase'
      || arch.meta.engineering_profile !== 'deployment-ownership' || !(arch.boundaries?.length >= 2)
      || arch.components.length > 40 || !(arch.connections?.length <= 64) || !automaticGeometry(arch)) return;
  const diagnostics = [];
  try {
    const result = withIsolatedDiagnosticRecording(() => {
      for (const adjusted of plan.frameChannelCandidates()) {
        if (exceedsReadingHeight(adjusted.composition.viewBox) && !exceedsReadingHeight(plan.composition.viewBox)) continue;
        checked ??= checkArchitecture(artifact, baselineSvg ?? plan.renderSvg());
        if (!checked.ok || checked.composition.issues.length) return;
        const svg = adjusted.renderSvg();
        const after = checkArchitecture(artifact, svg);
        if (after.ok && !after.composition.issues.length
            && after.composition.metrics.minProjectedNodeTextPx >= checked.composition.metrics.minProjectedNodeTextPx
            && after.composition.metrics.minLabelRouteClearance >= checked.composition.metrics.minLabelRouteClearance) {
          return { plan: adjusted, svg, checked: after };
        }
      }
    }, { diagnostics, capture: true });
    if (!diagnostics.length) return result;
  } catch (error) {
    if (!error.archifyDiagnostics?.length) throw error;
  }
}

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
  const layoutJsonMode = runtime.argv.includes('--layout-json');
  const layoutFormat = parseLayoutFormatArg(runtime.argv);
  const cliArgs = stripLayoutFormatArgs(runtime.argv.filter((arg) => arg !== '--layout-json'));
  const { diagram: arch, template, outPath, sourceEvidence, sourceWarnings } = await loadDiagramWithBrandMarks({
    rendererDir: __dirname,
    diagramType: 'architecture',
    defaultExample: 'web-app.architecture.json',
    argv: cliArgs,
  });

  return renderPrepared({ arch, template, sourceEvidence, sourceWarnings, outPath, runtime, layoutJsonMode, layoutFormat });
}

// Internal callers supply verified data in memory. File-based entry points
// always use loadDiagramWithBrandMarks, including repository verification.
export async function renderPreparedArchitecture(arch, sourceEvidence, cwd) {
  validateDiagramInput('architecture', arch, cwd);
  await prepareDiagramBrandMarks('architecture', arch);
  const template = diagramTemplate(fileURLToPath(new URL('../../', import.meta.url)));
  return renderPrepared({ arch, template, sourceEvidence, layoutJsonMode: false });
}

function renderPrepared({ arch, template, sourceEvidence, sourceWarnings, outPath, runtime, layoutJsonMode, layoutFormat }) {
  const artifact = { diagram: arch, template, diagramType: 'architecture', meta: arch.meta, cards: arch.cards, sourceEvidence };
  const choice = chooseArchitecture(artifact);
  const compiled = choice?.plan ?? compileArchitecture(arch);
  const { buildLayoutReport } = compiled;
  const validate = () => validateWithRepairs({
    arch, compiled, template, sourceEvidence, layoutJsonMode, compileArchitecture,
  });

  if (layoutJsonMode) {
    const reportOptions = layoutFormat ? { format: layoutFormat } : undefined;
    try {
      if (!choice) validate();
    } catch (error) {
      // A rejected layout is still useful repair evidence. Input/implementation
      // failures must retain their existing failure boundary, not partial geometry.
      if (!error.archifyDiagnostics?.length) throw error;
      const report = buildLayoutReport(reportOptions);
      runtime.stdout.write(JSON.stringify({
        ...report,
        ...rendererFailure(error),
        contract: report.contract ?? 'archify-architecture-layout-v1',
      }, null, 2) + '\n');
      runtime.exitCode = 1;
    }
    if (!runtime.exitCode) {
      const adjusted = tryFrameChannel(artifact, compiled, choice?.svg, choice?.checked);
      const report = (adjusted?.plan ?? compiled).buildLayoutReport(reportOptions);
      runtime.stdout.write(JSON.stringify(report, null, 2) + '\n');
    }
  } else {
    const baselineSvg = choice?.svg ?? validate();
    const adjusted = tryFrameChannel(artifact, compiled, baselineSvg, choice?.checked);
    let svg = adjusted?.svg ?? baselineSvg;
    if (choice && choice.row.strategy !== 'automatic') {
      const layoutChoice = { strategy: choice.row.strategy, candidates: choice.candidates };
      if (adjusted) {
        layoutChoice.postSelectionAdjustment = {
          kind: 'frame-channel',
          baseline: choice.row,
          delivered: architectureCost(arch, adjusted).cost,
        };
      }
      const encoded = encodeURIComponent(JSON.stringify(layoutChoice));
      svg = svg.replace('<svg ', '<svg data-layout-choice="' + encoded + '" ');
    }
    if (!runtime) return renderDiagramHtml({ ...artifact, svg });
    const finalPlan = adjusted?.plan ?? compiled;
    const warnings = [...sourceWarnings, ...architectureRouteAdvisories(finalPlan.composition)];
    writeDiagram({ ...artifact, warnings, outPath, svg, layoutReport: finalPlan.buildLayoutReport });
  }
}

if (sameEntry(process.argv[1], fileURLToPath(import.meta.url)).status === 'match') {
  await renderFile();
}
