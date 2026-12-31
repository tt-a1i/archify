import { withIsolatedDiagnosticRecording, rendererFailure } from '../shared/diagnostics.mjs';
import { rendererEnv } from '../shared/renderer-context.mjs';
import { addEndpointSideRepair, canProbeSceneRepairs } from '../shared/reference-repair.mjs';

import { assignMissingStageRows, captionLines, compactStageTops, layout, layoutFailure, measureDataflow, rowTops, stageX, stageWidth, withStageSpace, withLabelGutters, flowStrokeWidth, portSpan } from './dataflow-layout.mjs';

import { createDataflowRepairs, nodeEditPreservesLabels } from './dataflow-repairs.mjs';
import { createDataflowRouting } from './dataflow-routing.mjs';
import { crossingChannel, crowdedExchanges, detachedFlowLabels, diagonalExchange, inletShaftClearance, interRowChannels, terminalChannel, verticalExchanges, verticalReturnPlans } from './dataflow-tracks.mjs';
import { createDataflowValidation } from './dataflow-validation.mjs';
import { flowLabelSize } from './label-capacity.mjs';
import { createDataflowLabels } from './dataflow-labels.mjs';
import { createDataflowOutput } from './dataflow-svg.mjs';
import { createDataflowProposals, labelEditFits } from './dataflow-proposals.mjs';
import { hasPinnedFlowGeometry, hasPinnedFlowPosition } from './joint-label-routing.mjs';
import { captionBypasses } from './label-ownership.mjs';
import { blockedReturn, clearsTurns, separateCounterflows, sharedCorridorCount } from './return-routing.mjs';
import { rowBypasses, clearsRowCrossing, compactColumn, crowdedRowOptions, clearerGrid, findSkipStageVerticalBypasses, skipStageCrossingStats, acceptSkipStageBypass } from './row-bypasses.mjs';
import { clearCrowdedTracks } from './crowded-tracks.mjs';
import { throughLaneOrders } from './through-lanes.mjs';
import { orderedGrids } from './ordered-lanes.mjs';
import { bridgeRows, chooseFanLayout, incomingFans } from './incoming-fans.mjs';

import { asArray, anchor, rectsOverlap, segmentIntersectsRect, routeHonorsEndpointSides, normalizeRoutePoints, legacyDefaultFromSide as defaultFromSide, legacyDefaultToSide as defaultToSide } from '../shared/geometry.mjs';

const repairs = createDataflowRepairs({ compileDataflowScene, compileRepairCandidate, measureDataflow });

export function compileDataflow(input) {
  const { dataflow, verifyRenderedSvg } = input;
  const { nodes, flows, meta } = dataflow;
  const qualityProfile = input.qualityProfile || rendererEnv().ARCHIFY_QUALITY_PROFILE || meta?.quality_profile;
  const options = { ...input, qualityProfile };
  const eligible = options.discoverFixes !== false && verifyRenderedSvg && qualityProfile === 'showcase'
    && nodes.length <= 40 && flows.length <= 64 && meta?.viewBox === undefined
    && nodes.some(node => node.row !== undefined)
    && !nodes.some(node => node.yOffset !== undefined)
    && !flows.some(flow => ['via', 'channelX', 'channelY', 'labelAt', 'labelDx', 'labelDy', 'labelSegment', 'fromSide', 'toSide']
      .some(field => flow[field] !== undefined));
  // Only expand unpinned tracks. Row membership, stage membership,
  // classifications, labels and endpoint identities remain unchanged.
  const allowGrowth = rendererEnv().ARCHIFY_AUTOMATIC_REFLOW === '1';
  const flexible = (allowGrowth || eligible) && qualityProfile === 'showcase' && verifyRenderedSvg && !meta?.viewBox
    && nodes.length <= 40 && flows.length <= 64 && !nodes.some(n => n.width || n.yOffset !== undefined)
    && !flows.some(hasPinnedFlowGeometry);
  const hasDenseSplit = !options.wideSplits && qualityProfile === 'showcase' && meta?.viewBox === undefined
    && !nodes.some(node => node.width !== undefined)
    && nodes.some(node => node.height === undefined && node.yOffset === undefined
      && flows.filter(flow => flow.from === node.id).length >= 5
      && !flows.some(flow => (flow.from === node.id || flow.to === node.id) && hasPinnedFlowGeometry(flow)));
  try {
    return eligible || flexible || hasDenseSplit
      ? withIsolatedDiagnosticRecording(() => compileDataflowScene(options), { capture: true }).svg
      : compileDataflowScene(options).svg;
  } catch (error) {
    if (layoutFailure(error)) {
      // Keep row selection independent of the alternate anchors. A grid
      // rescued early can displace another grid with much clearer routes.
      const pairs = qualityProfile === 'showcase' && meta?.viewBox === undefined
        && !nodes.some(node => node.width !== undefined) && verticalExchanges(dataflow);
      if (pairs?.size) {
        try {
          const retry = withIsolatedDiagnosticRecording(() =>
            compileDataflowScene({ ...options, discoverFixes: false, verticalPairs: pairs }, { verifyBase: true }));
          if (retry && (!error.visibleLegend || retry.svg.includes(' data-legend=""'))) return retry.svg;
        } catch (retry) {
          if (!layoutFailure(retry)) throw retry;
        }
      }
      // When compact ports crowd a five-way split's captions, retry once with
      // expanded outgoing-split spacing under the same authored constraints.
      if (hasDenseSplit) {
        try {
          const retry = withIsolatedDiagnosticRecording(() =>
            compileDataflowScene({ ...options, discoverFixes: false, wideSplits: true }, { verifyBase: true }));
          if (retry && (!error.visibleLegend || retry.svg.includes(' data-legend=""'))) return retry.svg;
        } catch (retry) {
          if (!layoutFailure(retry)) throw retry;
        }
      }
      // In a positioned grid only change the free space around rows
      // and columns. A card wider than its stage needs automatic mode.
      if (flexible && (allowGrowth || !error.archifyDiagnostics.some(d => d.code.startsWith('dataflow/node-')))) {
        // First grow the columns for their copy. Reserve another three
        // label rows plus clearance for a blocked vertical exchange.
        for (const space of [{ gutter: 48, rowGap: 0 }, { gutter: 80, rowGap: 3 * layout.labelH + 4 }]) {
          try {
            const retry = withIsolatedDiagnosticRecording(() => withStageSpace(dataflow, space, () =>
              compileDataflowScene({ ...options, discoverFixes: false }, { verifyBase: true })));
            if (retry && (!error.visibleLegend || retry.svg.includes(' data-legend=""'))) return retry.svg;
          } catch (retry) {
            if (!layoutFailure(retry)) throw retry;
          }
        }
      }
      if (eligible) repairs.addVerifiedStageRowRepair(error, options);
      if (options.discoverFixes !== false) {
        repairs.addPresentationRepair(error, options);
        repairs.addReferenceRepairs(error, options);
        addEndpointSideRepair(dataflow, 'flows', error.archifyDiagnostics, compileRepairCandidate, {
          ...options, hasVisibleLegend: error.visibleLegend, baselineLabelGeometry: error.referenceLabelGeometry,
        });
      }
    }
    throw error;
  }
}

function compileRepairCandidate(dataflow, options) {
  const { svg, referenceLabelGeometry, endpointRoute } = compileDataflowScene({ ...options, dataflow });
  return { renderSvg: () => svg, referenceLabelGeometry, endpointRoute };
}

function finishLayout(scene, verified) {
  const accept = candidate => (!scene.svg.includes(' data-legend=""') || candidate.svg.includes(' data-legend=""'))
    && verified(candidate);
  // A shorter local detour can hide the congestion that triggers a much
  // better row order. Keep gap routes until after the whole-grid search.
  const straight = scene.straighten?.(accept);
  const finished = scene.improveRows?.(straight ?? scene) ?? straight ?? scene.clearTracks?.(accept);
  const chosen = finished ?? scene;
  // A local edit must not move a crossing to another pair. When whole
  // columns move, compare the finished grids, including rounded corners.
  if (chosen.crossings && scene.alternatives?.length) {
    scene.alternatives.sort((a, b) => a.crossings - b.crossings || a.bends - b.bends);
    for (const next of scene.alternatives) {
      if (next.crossings >= chosen.crossings) break;
      if (clearerGrid(chosen, next) && accept(next)) return next;
    }
  }
  return finished;
}

export function compileStageCandidate(options, space) {
  const build = () => compileDataflowScene({ ...options, discoverFixes: false }, { verifyBase: true });
  return space ? withStageSpace(options.dataflow, space, build) : build();
}

function preservesRouting(before, after, { outside, compareRows, inletPair, tops } = {}) {
  // A row channel can move the same crossing off the rounded corners
  // and onto straight shafts where the automatic crossover is clear.
  const sameInlet = after?.crossings === 1 && inletPair?.every(flow => after.crossedFlows.has(flow));
  if (!after || (after.crossings > before.crossings && !sameInlet)
    || after.mergedTurns > before.mergedTurns || after.touchingTurns > before.touchingTurns) return false;
  if (before.crowdedInlet && before.roundedDiagonals.length === 2) {
    const [a, b] = before.roundedDiagonals;
    if (inletShaftClearance(a, after.routes.get(a).points, b, after.routes.get(b).points)) return false;
  }
  // A tighter stack or a reserved track must clear the existing grid
  // without adding height or forcing a new caption break.
  const stack = tops || outside?.internal;
  if ((outside?.inner || stack) && (after.crossings || after.height > before.height)) return false;
  if (sharedCorridorCount(after) > (outside?.inner ? 0 : sharedCorridorCount(before))) return false;
  // A skip around a pinned chain or a different row order may need
  // one extra detour. Only spend it when all crossings disappear.
  const clearsSkip = outside?.sides && !outside.inner && !after.crossings;
  const detour = (compareRows && !after.crossings) || (clearsSkip && outside.over);
  if (after.bends > before.bends + (detour ? 2 : 0)) return false;
  // A clear exchange can move a third inlet onto a free face. Keep
  // the original ports if a reroute leaves just as many crossings.
  const stillCrossed = after.crossings > 0 && after.crossings === before.crossings;
  const obstacles = [...after.boxes.values()];
  for (const [flow, path] of after.routes) {
    const prior = before.routes.get(flow);
    // A skip may already need a detour. Do not add one to clear the inlet.
    if (sameInlet && before.crowdedInlet && path.bends > Math.max(2, prior.bends)
        && inletPair.some(f => f.from === flow.from)) return false;
    // A wrapped heading can occupy the spare row above a terminal pair.
    if (outside?.inner && (flow === outside.flow || flow === outside.onward)) {
      const bottom = Math.max(after.headingBottom(flow.from), after.headingBottom(flow.to));
      if (path.points.some(([, y]) => y < bottom + 4)) return false;
    }
    if (path.rect) {
      if (obstacles.some(rect => rectsOverlap(path.rect, rect, 4))) return false;
      obstacles.push(path.rect);
    }
    if (stack && path.rect?.lines && !prior.rect?.lines) return false;
    if ((stillCrossed || hasPinnedFlowGeometry(flow))
      && (path.sides.fromSide !== prior.sides.fromSide || path.sides.toSide !== prior.sides.toSide)) return false;
    const limit = clearsSkip && flow === outside.flow ? 1.65 : 1.35;
    if (path.stretch > Math.max(limit, prior.stretch) + 0.0001) return false;
  }
  // A side pin follows its card. Absolute route and label pins cannot move.
  return clearsTurns(before, after, 0, hasPinnedFlowPosition);
}

function compileDataflowScene(options, { verifyBase = false } = {}) {
  // A candidate may win a local comparison and then a global one.
  // Recheck after any change to the SVG, including label-only edits.
  const approved = new Set();
  function verified({ svg }) {
    if (!options.verifyRenderedSvg || approved.has(svg)) return true;
    if (!options.verifyRenderedSvg(svg, options.dataflow, { complete: true })) return false;
    approved.add(svg);
    return true;
  }
  const channelProbe = {};
  const scene = completeScene({ ...options, channelProbe }, verified);
  // A long bridge can improve one row order just enough to displace a
  // better one. Compare once after both grids have finished routing.
  if (channelProbe.used && scene.routing?.crossings) {
    try {
      const alternate = withIsolatedDiagnosticRecording(() => completeScene({
        ...options, discoverFixes: false, channelProbe: { stageOnly: true },
      }, verified));
      if (alternate.routing?.crossings === 0 && preservesRouting(scene.routing, alternate.routing, { compareRows: true })
          && (!scene.svg.includes(' data-legend=""') || alternate.svg.includes(' data-legend=""'))
          && verified(alternate)) return alternate;
    } catch (error) {
      if (!layoutFailure(error)) throw error;
    }
  }
  return verifyBase && !verified(scene) ? null : scene;
}

function completeScene(options, verified) {
  const grid = compileDataflowRows(options, verified);
  const finished = finishLayout(grid, verified);
  const chosen = grid.untangle?.(finished ?? grid) ?? finished ?? grid;
  const scene = grid.tryFans?.(chosen) ?? chosen;
  const before = scene.routing;
  if (before && options.qualityProfile === 'showcase') {
    const aligned = grid.alignStages?.(scene);
    if (aligned) return aligned;
    // Measure only the finished captions. Enlarging a gap may change
    // the required font size, row order, or an otherwise direct route.
    const bypass = options.dataflow.nodes.some(node => node.row !== undefined)
      ? blockedReturn(before) : terminalChannel(before, options.dataflow) ?? before.sideBypass;
    const refits = [{ wideSplits: false }];
    if (before.hasDenseSplit) refits.unshift({ wideSplits: true });
    const compact = !bypass && compactStageTops(options.dataflow, before);
    if (compact) refits.unshift({ tops: compact });
    const pair = before.roundedDiagonals;
    if (pair.length === 2 && before.crowdedInlet) {
      // The diagonals compete for one row channel. Try them top to bottom
      // before reserving one padded card's width for the bypass captions.
      const order = [...pair].sort((a, b) => before.boxes.get(a.from).cy - before.boxes.get(b.from).cy);
      for (const diagonal of order) refits.push({ diagonals: [diagonal], currentWidth: true });
      for (const diagonal of order) refits.push({ diagonals: [diagonal], wideInlet: pair });
    } else if (pair.length === 2 && !before.crossings) {
      refits.push({ diagonals: pair });
    }
    let narrowInlet;
    // If the outer approach fails, still try the ordinary caption gutters.
    for (const outside of bypass?.inner || bypass?.internal ? [bypass, undefined] : [bypass]) {
      for (const { tops, currentWidth, ...refit } of refits) {
        try {
          const build = () => withIsolatedDiagnosticRecording(() => before.refit(outside, refit));
          const inletPair = refit.diagonals && pair;
          const gutter = refit.wideInlet ? layout.nodeW + 2 * layout.cardInset : 0;
          const roomy = currentWidth ? build() : withLabelGutters(options.dataflow, before, outside, build,
            { tops, gutter, force: refit.wideSplits || Boolean(inletPair) });
          // A refit must clear the elbows even without an artifact verifier.
          if (roomy?.routing?.renderRoundedCrossovers || roomy?.routing?.crowdedInlet) continue;
          if (!preservesRouting(before, roomy?.routing, { outside, tops, inletPair })
            || (scene.svg.includes(' data-legend=""') && !roomy.svg.includes(' data-legend=""'))
            || !verified(roomy)) continue;
          // A wider inlet can straighten an existing skip and separate the
          // arrowheads. Keep the verified narrow repair if neither side fits.
          const detour = currentWidth && roomy.routing.crossings && [...roomy.routing.routes].some(([flow, path]) =>
            path.bends > 2 && pair.some(f => f.from === flow.from));
          if (!detour) return roomy;
          narrowInlet ??= roomy;
        } catch (error) {
          if (!layoutFailure(error)) throw error;
        }
      }
    }
    if (narrowInlet) return narrowInlet;
    // A halo alone would cover a crowded inlet's neighbouring shaft.
    if (before.renderRoundedCrossovers && !before.crowdedInlet) {
      const resolved = { ...scene, svg: before.renderRoundedCrossovers() };
      if (verified(resolved)) return resolved;
    }
  }
  return scene;
}

function compileDataflowRows({ verifyRenderedSvg, discoverFixes = true, measureNodeEditGeometry = false, channelProbe, ...options }, verified) {
  const { nodes } = options.dataflow;
  function compileNodeEdit(index, edit, complete) {
    const dataflow = {
      ...options.dataflow,
      nodes: nodes.map((node, i) => i === index ? { ...node, ...edit } : node),
    };
    try {
      return withIsolatedDiagnosticRecording(() => {
        const next = compileDataflowScene({
          ...options,
          dataflow,
          discoverFixes: false,
          measureNodeEditGeometry: true,
        });
        if (verifyRenderedSvg && !verifyRenderedSvg(next.svg, dataflow, { complete })) return null;
        return next.nodeEditGeometry;
      });
    } catch (error) {
      if (!error.archifyDiagnostics?.length) throw error;
      return null;
    }
  }
  const tested = new Map();
  const verifyNodeRowEdit = discoverFixes && verifyRenderedSvg ? (index, row, measureBaseline) => {
    const key = `${index}/${row}`;
    if (!tested.has(key)) {
      if (tested.size >= (rowTops.length - 1) * 2) return false;
      tested.set(key, compileNodeEdit(index, { row }, false));
    }
    const nextGeometry = tested.get(key);
    return Boolean(nextGeometry && nodeEditPreservesLabels(measureBaseline(), nextGeometry));
  } : null;
  // Share the budget across inferred rows and port retries. A pin can change
  // both, so replay just the advertised edit against the original input.
  let remainingLabelProbes = 8;
  const verifyLabelEdit = discoverFixes ? (index, edit, baseline) => {
    if (!remainingLabelProbes) return false;
    remainingLabelProbes--;
    const flows = [...options.dataflow.flows];
    flows[index] = { ...flows[index], ...edit };
    const dataflow = { ...options.dataflow, flows };
    try {
      return withIsolatedDiagnosticRecording(() => {
        const next = compileDataflowScene({ ...options, dataflow, verifyRenderedSvg, discoverFixes: false });
        return labelEditFits(index, baseline(), next.referenceLabelGeometry())
          && (!verifyRenderedSvg || verifyRenderedSvg(next.svg, dataflow));
      });
    } catch (error) {
      if (!error.archifyDiagnostics?.length) throw error;
      return false;
    }
  } : null;
  const measurePresentationEdit = Boolean(verifyRenderedSvg && canProbeSceneRepairs(options.dataflow, { ...options, discoverFixes }));
  const compilation = { ...options, discoverFixes, verifyNodeRowEdit, verifyLabelEdit, measureNodeEditGeometry, measurePresentationEdit };
  const geometry = measureDataflow(options.dataflow, options.qualityProfile);
  // Row assignments do not pin connector geometry. A fixed or mixed
  // grid may spread its ports, but only with the same finished boxes.
  const pinnedRows = nodes.some(node => node.row !== undefined);
  const freeTracks = geometry.automaticShowcase && options.dataflow.flows.length <= 32
    && nodes.every(node => node.yOffset === undefined) && !options.dataflow.flows.some(hasPinnedFlowGeometry);
  const fans = freeTracks && verifyRenderedSvg && nodes.length <= 24 && nodes.every(node => node.height === undefined)
    && incomingFans(nodes, options.dataflow.flows, pinnedRows ? 3 : 4);
  const fixed = pinnedRows && nodes.every(node => node.row !== undefined);
  if (fixed && !fans) return compileAtRows(compilation, geometry);
  const { baseline, ordered, unshifted, alternative, distribute } = fixed ? { baseline: nodes } : assignMissingStageRows(options.dataflow, geometry, {
    verifyPlacement: discoverFixes ? (index, edit) => {
      const next = compileNodeEdit(index, edit, options.qualityProfile === 'showcase');
      return Boolean(next && nodeEditPreservesLabels(null, next));
    } : null,
  });
  const automaticTracks = freeTracks && !pinnedRows;
  const automaticRows = automaticTracks && nodes.length <= 24;
  const eligibleSpread = automaticRows && Boolean(verifyRenderedSvg);
  const orders = [];
  const compile = (rows, compareRows = Boolean(ordered || unshifted), routing) => {
    const result = compileAtRows({
      ...compilation, ...routing, automaticTracks, measureFans: pinnedRows && Boolean(fans),
      channelProbe: automaticRows && ordered && !routing ? channelProbe : undefined,
      measureSpreadLegend: eligibleSpread, dataflow: { ...options.dataflow, nodes: rows },
    }, geometry, compareRows);
    if (automaticRows && rows !== baseline && result.routing?.rowPlan && !routing) orders.push(result.routing.rowPlan);
    return result;
  };
  // Resolve local caption and terminal details only for the winning rows.
  // An extra turn around a hub must not disqualify a good global ordering.
  const finish = result => result.finishRouting ? result.finishRouting() : result;
  // Speculative layouts must pass the complete check. Discard diagnostics
  // from a rejected trial so the original failure remains actionable.
  function checkedRows(rows, routing, select) {
    if (!rows) return;
    return withIsolatedDiagnosticRecording(() => {
      try {
        const scene = select(finish(compile(rows, true, routing)));
        if (scene && verified(scene)) return scene;
      } catch (error) {
        if (!layoutFailure(error)) throw error;
      }
    });
  }
  const flexible = automaticRows && nodes.every(node => node.height === undefined);
  function alignStages(before) {
    // A planar order can still wrap a caption. Try the next bypass only
    // after fitting and checking the finished drawing.
    for (const grid of orderedGrids(options.dataflow, geometry.measureNode, before.routing)) {
      const aligned = fitGrid(before, grid);
      if (aligned) return aligned;
    }
    return fitGrid(before);
  }
  function fitGrid(before, grid) {
    const prior = before.routing;
    const rows = grid?.rows ?? bridgeRows(options.dataflow);
    if (!rows) return;
    const { lanes, outside, over, outlet, crossover, compact } = grid ?? {};
    const centered = Boolean(crossover || compact);
    const perimeterTrips = outlet ? 2 : lanes?.get(over)?.wrap ? 1 : 0;
    const initialPlan = lanes && { mode: centered ? 'centered' : 'default', lanes };
    return checkedRows(rows, { outside, initialPlan }, scene => {
      if (!scene.routing) return;
      // Reserve caption space for the actual facing ports before giving
      // up a side to resolve a temporarily crowded fan.
      const next = withLabelGutters(options.dataflow, scene.routing, outside,
        () => scene.routing.refit(outside), { force: true, lanes, previous: prior.routes });
      const plan = next?.routing;
      // A through lane can reduce several crossings to one. A local
      // fan can keep just the crossing between its two diagonals.
      const allowedCrossings = crossover || (lanes && !perimeterTrips && prior.crossings > 1) ? 1 : 0;
      const minimumSaved = grid && !centered ? 1 : 0;
      if (!plan || plan.roundedDiagonals.length || plan.crossings > allowedCrossings
        || plan.mergedTurns || plan.touchingTurns || sharedCorridorCount(plan)
        || plan.height > prior.height || (compact && plan.height === prior.height)
        || detachedFlowLabels(plan.routes, 0, layout.trackGap).size || !clearsTurns(prior, plan, minimumSaved)
        || (before.svg.includes(' data-legend=""') && !next.svg.includes(' data-legend=""'))) return;
      if (crossover && plan.crossings && !plan.crossedFlows.get(over)?.includes(crossover)) return;
      if (centered && plan.bends > prior.bends) return;
      if (perimeterTrips && plan.bends > prior.bends + 2) return;
      // Charge perimeter routes for doubling back beyond the Manhattan
      // distance between their final ports. Centered grids must fit
      // within that distance, independent of caption gutter widths.
      const travelLimit = centered ? 0 : 3 * layout.colGap * (perimeterTrips || prior.crossings - plan.crossings);
      let extra = 0;
      for (const [flow, route] of plan.routes) {
        const previous = prior.routes.get(flow);
        const maxBends = centered || !lanes ? 2 : flow === over ? 4 : 3;
        if ((flow === over || outlet) && !plan.clearsHeadings?.(route)) return;
        if (route.bends > maxBends || route.stretch > (lanes?.get(flow)?.wrap ? 3 : 1.35)
          || (route.rect?.lines && !previous.rect?.lines)) return;
        extra += route.length - (perimeterTrips || centered ? route.direct : previous.length);
      }
      if (grid && extra > travelLimit + 0.0001) return;
      return next;
    });
  }
  function tryFans(before, legend = before?.svg.includes(' data-legend=""')) {
    if (!fans || (before && !before.routing)) return;
    const rows = before ? nodes.map(node => ({ ...node, row: before.routing.boxes.get(node.id).row })) : ordered ?? baseline;
    const seeds = { fans, rows, pinnedRows, alternate: before ? ordered : distribute?.(), dataflow: options.dataflow };
    return chooseFanLayout(before, seeds, seed => checkedRows(seed, { fans }, scene => {
      const { straighten, clearTracks, ...next } = finishLayout(scene, verified) ?? scene;
      if (!next.routing || (legend && !next.svg.includes(' data-legend=""'))) return;
      if (pinnedRows && rows.some(({ id }) => {
        const a = before.routing.boxes.get(id), b = next.routing.boxes.get(id);
        return a.y !== b.y || a.x !== b.x || a.height !== b.height || a.width !== b.width;
      })) return;
      const loose = detachedFlowLabels(next.routing.routes, 0, 14);
      const labels = loose.size && next.routing.finishLabels(loose);
      return labels ? { ...next, ...labels } : next;
    }));
  }
  // Compare a compact read/write column with the inferred layout. It
  // can also recover a failed layout without displacing a visible key.
  function compactExchange() {
    if (!flexible || !ordered || !distribute || options.verticalPairs) return;
    const compact = compactColumn(ordered, options.dataflow, distribute);
    return compact && checkedRows(compact.rows, compact.routing, scene => {
      const { straighten, clearTracks, ...next } = finishLayout(scene, verified) ?? scene;
      const plan = next.routing;
      if (!plan || next.crossings > 1 || next.budget.maxBends > 4 || next.budget.maxStretch > 2
        || plan.mergedTurns || plan.touchingTurns || sharedCorridorCount(plan)
        || [...plan.routes.values()].filter(route => !route.bends).length * 2 < plan.routes.size) return;
      const loose = detachedFlowLabels(plan.routes, 0, 14);
      const labels = loose.size && plan.finishLabels(loose);
      if (!detachedFlowLabels(plan.routes).size) return labels ? { ...next, ...labels } : next;
    });
  }
  function chooseGrid() {
    let chosen = finish(compileInferredRows(baseline, ordered, alternative, compile, options.dataflow.flows, unshifted));
    if (!flexible || !chosen.crossings || !chosen.routing) return chosen;
    const compact = compactExchange();
    if (compact && compact.crossings < chosen.crossings && compact.bends <= chosen.bends
      && compact.budget.maxBends <= chosen.budget.maxBends && compact.distance <= chosen.distance * 1.08
      && (!chosen.svg.includes(' data-legend=""') || compact.svg.includes(' data-legend=""'))) return compact;
    // Keep already-routed alternatives for a final comparison. Do not
    // repeat the row search or route any additional diagrams.
    const alternatives = [];
    function tryRows(rows, accept, routing) {
      return checkedRows(rows, routing, next => {
        if (verifyRenderedSvg && next.routing && next.crossings < chosen.crossings) alternatives.push(next);
        return accept(chosen, next, routing?.outside) ? next : undefined;
      });
    }
    // Try a wider distribution when a blocked stage forces several
    // turns along one shaft. Then target any remaining intersections.
    let spread;
    if (chosen.routing.mergedTurns || chosen.budget.maxBends >= 4) {
      spread = distribute?.();
      chosen = tryRows(spread, clearsCrowdedTurns) ?? chosen;
    }
    if (!chosen.routing.rowPlan) return chosen;
    // All proposals must beat the same finished diagram. Their extra
    // bend and distance allowances cannot accumulate.
    let best = chosen;
    for (const { rows, ...routing } of rowBypasses([chosen.routing.rowPlan, ...orders])) {
      const next = tryRows(rows, clearsRowCrossing, routing);
      if (next && next.crossings < best.crossings) best = next;
      if (!best.crossings) break;
    }
    function improveRows(current) {
      let result;
      const improves = (_, next) => (!result || next.crossings < result.crossings)
        && clearsCrowdedTurns(current, next)
        && detachedFlowLabels(next.routing.routes, 0).size <= detachedFlowLabels(current.routing.routes, 0).size
        && clearsTurns(current.routing, next.routing);
      for (const { rows, channels } of crowdedRowOptions(current, spread)) {
        result = tryRows(rows, improves, { initialChannels: channels }) ?? result;
        if (result && !result.crossings) break;
      }
      return result;
    }
    function untangle(current) {
      if (!verifyRenderedSvg || !current.routing || current.crossings < 4) return;
      const seed = spread ?? distribute?.();
      if (!seed) return;
      // Try one order and its reflection. If neither works, check
      // whether a vertical fork needs the inter-row tracks to itself.
      for (const reserve of [false, true]) {
        let result;
        for (const rows of throughLaneOrders(seed, options.dataflow, { reserve })) {
          result = checkedRows(rows, {}, scene => {
            const next = finishLayout(scene, verified) ?? scene;
            if (result && next.crossings >= result.crossings) return;
            if (next.routing && next.routing.counterflows.length <= current.routing.counterflows.length
              && (!current.svg.includes(' data-legend=""') || next.svg.includes(' data-legend=""'))
              && clearerGrid(current, next)) return next;
          }) ?? result;
        }
        if (result) return result;
      }
    }
    return best.crossings ? { ...best, improveRows, alternatives, untangle } : best;
  }
  try {
    const scene = chooseGrid();
    return { ...scene, tryFans: fans ? tryFans : undefined, alignStages: flexible ? alignStages : undefined };
  } catch (failure) {
    if (!layoutFailure(failure)) throw failure;
    const compact = compactExchange();
    if (compact && (!failure.visibleLegend || compact.svg.includes(' data-legend=""'))) return compact;
    if (!eligibleSpread) throw failure;
    const stages = new Map();
    for (const node of nodes) {
      if (!stages.has(node.stage)) stages.set(node.stage, []);
      stages.get(node.stage).push(node);
    }
    const rowMap = new Map();
    for (const group of stages.values()) {
      group.forEach((node, index) => rowMap.set(node,
        group.length === 1 ? 2 : Math.round(4 * index / (group.length - 1))));
    }
    const spread = nodes.map(node => ({ ...node, row: rowMap.get(node) }));
    const candidate = checkedRows(spread, undefined, scene =>
      !failure.visibleLegend || scene.svg.includes(' data-legend=""') ? scene : undefined);
    // A spread that recovers validation can still collapse several
    // incoming arrows onto the same shaft.
    if (candidate) return fans ? { ...candidate, tryFans } : candidate;
    // A vertical read/write pair has its own alternate anchors. Give
    // those a chance before selecting a fallback without a comparison.
    const recovered = fans && (options.verticalPairs || !verticalExchanges(options.dataflow).size)
      && tryFans(undefined, failure.visibleLegend);
    if (recovered) return recovered;
    throw failure;
  }
}

function clearsCrowdedTurns(before, after) {
  const a = before.routing, b = after.routing;
  // Moving one row and one stage farther can untangle a fan. Spend that
  // distance only when it removes both a crossing and the last ambiguous
  // caption, including labels just outside the 4px clearance.
  const untanglesLabels = () => b.crossings < a.crossings
    && after.distance <= before.distance + layout.colGap + (rowTops[1] - rowTops[0])
    && detachedFlowLabels(a.routes, 4).size > 0 && !detachedFlowLabels(b.routes, 4).size
    && clearsTurns(a, b);
  return b && b.mergedTurns <= a.mergedTurns && b.touchingTurns <= a.touchingTurns
    && (b.mergedTurns < a.mergedTurns || b.crossings < a.crossings || after.budget.maxBends < before.budget.maxBends)
    && b.crossings <= a.crossings && b.bends < a.bends
    && b.width <= a.width && b.height <= a.height + 36
    && (after.distance + 48 * b.bends <= before.distance + 48 * a.bends || untanglesLabels())
    && after.budget.maxBends <= before.budget.maxBends
    && after.budget.maxStretch <= Math.max(1.35, before.budget.maxStretch) + 0.0001
    && sharedCorridorCount(b) <= sharedCorridorCount(a)
    && detachedFlowLabels(b.routes).size <= detachedFlowLabels(a.routes).size
    && (!before.svg.includes(' data-legend=""') || after.svg.includes(' data-legend=""'));
}

function compileInferredRows(baseline, ordered, alternative, compile, flows, unshifted) {
  if (!ordered && !unshifted) return compile(baseline);
  const tryLayout = rows => {
    if (!rows) return null;
    try { return compile(rows); }
    catch (error) {
      if (!layoutFailure(error)) throw error;
      return null;
    }
  };
  // A clean assignment with fewer bends than the original row changes
  // would require needs no second full routing pass.
  const candidate = tryLayout(ordered) ?? (ordered ? tryLayout(unshifted) : null);
  if (candidate && !candidate.crossings && candidate.budget.maxBends <= 2 && candidate.budget.maxStretch <= 1.35
    && baseline.every(node => node.yOffset === undefined && node.height === undefined)) {
    const lookup = new Map(baseline.map(node => [node.id, node]));
    const changed = flows.filter(flow => {
      const from = lookup.get(flow.from), to = lookup.get(flow.to);
      return from && to && from.stage !== to.stage && from.row !== to.row;
    });
    if (candidate.bends < changed.length * 2) return candidate;
  }
  const cost = layout => layout.distance + layout.bends * 48 + layout.crossings * 160;
  function better(original, next) {
    if (!original || !next) return original || next;
    const fewerConflicts = next.crossings < original.crossings && next.bends < original.bends;
    // One short branch around a sibling can have the largest stretch
    // even when the new order removes several longer detours. Allow it
    // only if fewer routes exceed the target and none doubles back far
    // enough to cost more than a round trip.
    const shorterDetours = fewerConflicts && next.distance < original.distance
      && next.budget.maxBends <= original.budget.maxBends && next.budget.maxStretch <= 2
      && next.budget.routesOverSuggestedBends <= original.budget.routesOverSuggestedBends
      && next.budget.routesOverSuggestedStretch < original.budget.routesOverSuggestedStretch;
    return next.crossings <= original.crossings && cost(next) < cost(original)
      && (fewerConflicts || next.budget.routesOverSuggestedBends <= original.budget.routesOverSuggestedBends)
      && (shorterDetours || next.budget.maxStretch <= Math.max(1.35, original.budget.maxStretch) + 0.0001)
      ? next : original;
  }
  let original;
  try {
    original = compile(baseline);
  } catch (error) {
    if (!layoutFailure(error)) throw error;
    const recovery = candidate ?? tryLayout(unshifted) ?? tryLayout(alternative?.());
    if (recovery) return recovery;
    throw error;
  }
  const selected = better(original, candidate);
  if (!alternative || !selected.crossings || selected !== original) return selected;
  return better(original, tryLayout(alternative()));
}

function compileAtRows(input, geometry, compareRows = false) {
  const {
    dataflow, template, sourceEvidence, qualityProfile, discoverFixes, inspectLayout, verifyNodeRowEdit, verifyLabelEdit, measureNodeEditGeometry,
    measurePresentationEdit, measureSpreadLegend, automaticTracks, verticalPairs: retryPairs, outside: rowBypass, compareTies, initialChannels, fans, measureFans, wideSplits,
  } = input;
  const { automaticShowcase, initialViewBox, contextFontMinimum, measureNode, fitCaption, cardMinimum } = geometry;
  const reflowLabels = dataflow.meta?.viewBox === undefined && rendererEnv().ARCHIFY_AUTOMATIC_REFLOW === '1';
  // Keep the policy with the measured plate through wrapping and route
  // repairs. A pinned caption keeps its original mask even on an auto canvas.
  function measureLabel(flow, lines = captionLines(flow)) {
    const reflow = reflowLabels && flow.labelAt === undefined;
    return { ...flowLabelSize(flow, lines, reflow, fitCaption), lines, reflow, fitCaption };
  }

  function build({
    mode: portPlan, channels, lanes, splitCorners, exchanges, turn, returns, verticalPairs = retryPairs, outside = rowBypass, skipBypasses,
  }, probe, capture) {
    // Mirrors the authored minimum in schemas/dataflow.schema.json: a repair that
    // would need a node shorter than the schema allows cannot be offered.
    const minimumNodeHeight = 36;
    const viewBox = [...initialViewBox];

    function stageFrame(stage, index) {
      return {
        id: index,
        label: stage.label,
        kind: 'stage',
        x: stageX(index) - stageWidth(index) / 2,
        y: layout.stageY,
        width: stageWidth(index),
        height: viewBox[1] - layout.stageY - layout.stageBottomPad,
        radius: 10,
      };
    }

    const nodes = new Map(asArray(dataflow.nodes).map((node) => [node.id, measureNode(node)]));
    const automaticSourceSides = new Map();
    // Move one outgoing arrow off a crowded mixed side when its
    // perpendicular exit has capacity and reaches the target with a clear corner.

    if (automaticShowcase && portPlan === 'rebalance') {
      const flows = asArray(dataflow.flows);
      for (const node of nodes.values()) {
        const authored = dataflow.nodes.find(item => item.id === node.id);
        if (authored.height !== undefined || authored.yOffset !== undefined) continue;
        const incident = flows.filter(flow => flow.from === node.id || flow.to === node.id);
        if (incident.some(hasPinnedFlowGeometry)) continue;
        const sides = { left: [], right: [], top: [], bottom: [] };
        for (const flow of incident) {
          const from = nodes.get(flow.from), to = nodes.get(flow.to);
          if (!from || !to) continue;
          const incoming = flow.to === node.id;
          const side = incoming ? defaultToSide(from, to)
            : automaticSourceSides.get(flow) || defaultFromSide(from, to);
          sides[side].push({ flow, incoming, width: flowStrokeWidth(flow) });
        }
        const choices = [];
        for (const side of ['left', 'right']) {
          const items = sides[side];
          if (!items.some(item => item.incoming) || portSpan(items) <= node.height) continue;
          for (const item of items.filter(item => !item.incoming)) {
            const target = nodes.get(item.flow.to), dy = target.cy - node.cy;
            if (Math.abs(dy) < (node.height + target.height) / 2 + 16) continue;
            const alternate = dy > 0 ? 'bottom' : 'top';
            if (portSpan([...sides[alternate], item]) > node.width) continue;
            const toSide = defaultToSide(node, target);
            if (toSide !== 'left' && toSide !== 'right') continue;
            const start = anchor(node, alternate), end = anchor(target, toSide);
            const points = normalizeRoutePoints([start, [start[0], end[1]], end]);
            if (!routeHonorsEndpointSides(points, alternate, toSide)) continue;
            if ([...nodes.values()].some(other => points.slice(1).some((point, index) =>
              segmentIntersectsRect({ start: points[index], end: point }, other, 2)
              && !((other.id === node.id && index === 0)
                || (other.id === target.id && index === points.length - 2))))) continue;
            choices.push({ flow: item.flow, alternate,
              distance: Math.abs(start[0] - end[0]) + Math.abs(start[1] - end[1]) });
          }
        }
        choices.sort((a, b) => a.distance - b.distance);
        if (choices.length) automaticSourceSides.set(choices[0].flow, choices[0].alternate);
      }
    }

    if (portPlan === 'rebalance' && !automaticSourceSides.size) return null;
    const routing = createDataflowRouting({ dataflow, nodes, viewBox, automaticShowcase, automaticTracks, probe, outside, skipBypasses, compareTies, verticalPairs,
      automaticSourceSides, stageFrame, trackMode: portPlan, channels, lanes, splitCorners, exchanges, turn, returns, fans, wideSplits,
      wideInlet: input.wideInlet });
    if (capture) capture.hasDenseSplit = routing.hasDenseSplit;
    const {
      pathFor, flowSides, automaticPorts, pathCache, routable, related, crossingSegments,
      intersectionCount, crosses, length, foldsBack, supportsAutomaticCrossover,
      compactCorridors, intrudesNode, sharesCorridor, crossingFlows, readingCost, unrelated,
      resolvedCrossoverFlows,
    } = routing;

    const nodeSteps = new Map();
    for (const [index, flow] of asArray(dataflow.flows).entries()) {
      if (!nodeSteps.has(flow.from)) nodeSteps.set(flow.from, index);
      if (!nodeSteps.has(flow.to)) nodeSteps.set(flow.to, index + 1);
    }
    for (const [index, node] of asArray(dataflow.nodes).entries()) {
      if (!nodeSteps.has(node.id)) nodeSteps.set(node.id, index);
    }

    const labelState = createDataflowLabels({
      dataflow, nodes, viewBox, automaticShowcase, automaticTracks, centered: portPlan === 'centered', measureLabel, probe, outside, stageFrame, verifyNodeRowEdit, pathFor, flowSides,
      automaticPorts, routable, intersectionCount, readingCost, intrudesNode, exchanges, verticalPairs,
      sharesCorridor, crossingFlows, supportsAutomaticCrossover, resolvedCrossoverFlows,
      crosses, related, unrelated, foldsBack, compactCorridors, pathCache,
    });
    const { labelPoint, resolvedLabelPoints, resolvedLabelRects, compositionFrames } = labelState;
    const output = createDataflowOutput({
      dataflow, nodes, viewBox, qualityProfile, automaticShowcase, contextFontMinimum, cardMinimum, sourceEvidence, compositionFrames,
      pathFor, flowSides, resolvedCrossoverFlows, resolvedLabelPoints, resolvedLabelRects,
      labelPoint, measureLabel, nodeSteps, automaticPorts,
    });
    const { renderSvg, ensureAutoLegendFits, legendEntries, legendLayout, flowLabelMask, flowMarkerId, changeReview, changeMarkers, measureStageHeader } = output;
    if (rowBypass?.inner) {
      capture.headingBottom = id => {
        const index = nodes.get(id).stage;
        return measureStageHeader(dataflow.stages[index], index).lastLineBottom;
      };
    }
    // A perimeter track and its caption may pass several headings.
    // Check the actual wrapped titles after the final gutter refit.
    if (lanes) capture.clearsHeadings = ({ points, rect }) => compositionFrames.every((frame, i) => {
      const bottom = measureStageHeader(dataflow.stages[i], i).lastLineBottom;
      const heading = { ...frame, height: bottom - frame.y };
      return (!rect || !rectsOverlap(rect, heading, 4))
        && points.slice(1).every((end, j) => !segmentIntersectsRect({ start: points[j], end }, heading, 4));
    });
    let nodeEditGeometry;
    const registerNodeEditGeometry = (measure) => { nodeEditGeometry = measure; };
    const validation = createDataflowValidation({
      dataflow, nodes, viewBox, qualityProfile, contextFontMinimum, minimumNodeHeight,
      verifyNodeRowEdit, verifyLabelEdit, getNodeEditGeometry: () => nodeEditGeometry, measureStageHeader, pathFor, flowSides,
      resolvedCrossoverFlows, getResolvedLabelRects: () => resolvedLabelRects,
      getCompositionFrames: () => compositionFrames,
    });
    if (capture && !probe && routable.length <= 48) {
      const canGrowHeight = automaticShowcase && !dataflow.meta?.viewBox;
      capture.findSkipStageBypasses = () => findSkipStageVerticalBypasses({
        routable, nodes, pathFor, flowSides, viewBox, frames: compositionFrames, intrudesNode, skipBypasses, canGrowHeight,
      });
      capture.measureSkipStage = (flow) => ({
        stats: skipStageCrossingStats(routable, pathFor, viewBox),
        flowIndex: flow ? routable.indexOf(flow) : -1,
        points: flow ? pathFor(flow).points : null,
      });
    }
    return createDataflowProposals({
      dataflow, nodes, viewBox, probe, capture, automaticShowcase, automaticTracks, verifyNodeRowEdit, measurePresentationEdit,
      measureSpreadLegend, discoverFixes, inspectLayout, measureNodeEditGeometry, compareRows: compareRows || measureFans,
      getValidation: () => validation, template, qualityProfile,
      registerNodeEditGeometry, ensureAutoLegendFits, legendEntries, legendLayout, renderSvg, pathFor, flowSides,
      automaticPorts, pathCache, routable, intersectionCount, length, intrudesNode, readingCost,
      resolvedLabelRects, resolvedLabelPoints, resolvedCrossoverFlows, compositionFrames,
      flowLabelMask, flowMarkerId, labelPoint, nodeSteps, changeMarkers,
    });
  }

  function attempt(portPlan, probe, capture) {
    // Reuse the winning row assignment and port plan. A wider gap
    // needs a fresh route and label pass, not another grid search.
    if (automaticTracks && probe) {
      const { flow, side, baseline } = probe;
      capture.sideBypass = side === 'left' || side === 'right' ? { flow, side, internal: true } : baseline.sideBypass;
    }
    capture.refit = (outside, { diagonals, ...extra } = {}) => {
      let initialPlan = portPlan;
      // A later gap repair may share the target of a side bypass.
      // Keep its terminal faces while the new gutters move its riser.
      if (outside?.internal && probe?.points?.length === 5
        && ['top', 'bottom'].includes(probe.sides?.fromSide) && ['left', 'right'].includes(probe.sides.toSide)) {
        initialPlan = { ...portPlan, channels: new Map(portPlan.channels).set(probe.flow, probe.sides) };
      }
      if (diagonals) {
        const options = interRowChannels(dataflow, capture, {
          previous: portPlan.channels, inletPair: capture.crowdedInlet ? diagonals : undefined,
        });
        const diagonal = diagonals.find(flow => options.has(flow) && !portPlan.channels?.has(flow));
        if (!diagonal) return;
        const channels = new Map(portPlan.channels).set(diagonal, options.get(diagonal));
        initialPlan = { ...portPlan, mode: 'separate', channels };
      }
      return compileAtRows({
        ...input, ...extra, initialPlan, outside: outside ?? rowBypass, discoverFixes: false,
      }, measureDataflow(dataflow, qualityProfile));
    };
    return withIsolatedDiagnosticRecording(() => {
      try { return build(portPlan, probe, capture); }
      catch (error) {
        if (error?.archifyDiagnostics) error.archifyDiagnostics = rendererFailure(error).diagnostics;
        throw error;
      }
    }, { capture: Boolean(template && discoverFixes) });
  }

  function fits(candidate, baseline, crossing) {
    return candidate.width <= baseline.width && candidate.height <= baseline.height + 36
      && [...candidate.routes].every(([flow, route]) => {
        const prior = baseline.routes.get(flow);
        // Spend one extra turn on the outside approach only for a clear grid.
        const side = crossing?.get(flow)?.toSide;
        const extra = !candidate.crossings && (side === 'left' || side === 'right') && route.bends === 3 ? 1 : 0;
        return route.bends <= prior.bends + extra && route.stretch <= Math.max(1.35, prior.stretch) + 0.0001;
      });
  }

  function buildWithBypass(portPlan) {
    let baseline = {};
    let svg = attempt(portPlan, null, baseline);
    const tryOptions = (options, withinCrossingBudget) => {
      for (const proposal of options ?? []) {
        const candidate = {};
        try {
          const proposalSvg = attempt(portPlan, { ...proposal, baseline }, candidate);
          if (proposalSvg === null) continue;
          const before = baseline.routes.get(proposal.flow), after = candidate.routes.get(proposal.flow);
          if (fits(candidate, baseline)
            && after.bends <= 2
            && after.length <= before.length * 1.38
            && withinCrossingBudget(candidate)) {
            svg = proposalSvg;
            baseline = candidate;
            return true;
          }
        } catch (error) {
          if (!layoutFailure(error)) throw error;
        }
      }
      return false;
    };
    tryOptions(baseline.options, candidate =>
      [...candidate.crossedPairs].every(([pair, count]) => count <= (baseline.crossedPairs.get(pair) ?? 0))
      && (candidate.crossings < baseline.crossings || candidate.bends < baseline.bends));
    // A compact route can trade an unpinned crossing for a much shorter path.
    // Keep the completed diagram inside its original crossing budget. Run
    // at most two passes so one shortened path can release a second corridor.
    const originalCrossings = baseline.crossings;
    for (let pass = 0; pass < 2; pass++) {
      if (!tryOptions(baseline.compactOptions, candidate =>
        candidate.crossings <= originalCrossings && candidate.bends < baseline.bends)) break;
    }
    // Eliminate avoidable crossings where an unpinned skip-stage flow cuts
    // through an intermediate stage's intra-stage vertical flow using an
    // unobstructed exterior bottom-channel / top-channel (no node movement).
    const canGrowHeight = automaticShowcase && !dataflow.meta?.viewBox;
    for (let pass = 0; pass < 4; pass++) {
      const bypasses = baseline.findSkipStageBypasses?.();
      if (!bypasses?.length) break;
      const before = baseline.measureSkipStage().stats;
      if (!before.total) break;
      let accepted = false;
      for (const option of bypasses) {
        const skipBypasses = new Map(portPlan.skipBypasses);
        skipBypasses.set(option.flow, { fromSide: option.fromSide, toSide: option.toSide, channelY: option.channelY });
        const nextPlan = { ...portPlan, skipBypasses };
        const candidate = {};
        try {
          const nextSvg = withIsolatedDiagnosticRecording(() => attempt(nextPlan, null, candidate));
          if (!nextSvg || !candidate.measureSkipStage) continue;
          const after = candidate.measureSkipStage(option.flow);
          if (!acceptSkipStageBypass(before, after.stats, after.flowIndex, after.points, { canGrowHeight })) continue;
          svg = nextSvg;
          baseline = candidate;
          portPlan = nextPlan;
          accepted = true;
          break;
        } catch (error) {
          if (!layoutFailure(error)) throw error;
        }
      }
      if (!accepted) break;
    }
    return { svg, baseline, portPlan };
  }

  function finishTerminals(svg, baseline, portPlan, mode = 'bypass') {
    const straighten = mode !== 'bypass';
    if (baseline.crossings < 2 && ![...baseline.routes.values()].some(route => route.bends >= 4)) return { svg, baseline };
    // Regenerate the second option against the accepted first route. The
    // ordinary proposal checks still verify labels, pins and painted ink.
    const tried = new Set();
    while (tried.size < 2) {
      const option = baseline.terminalOptions(mode).find(({ flow }) => !tried.has(flow));
      if (!option) break;
      tried.add(option.flow);
      const candidate = {};
      try {
        const next = attempt(portPlan, { ...option, baseline }, candidate);
        if (!next || candidate.width > baseline.width || candidate.height > baseline.height
          || candidate.mergedTurns > baseline.mergedTurns || candidate.touchingTurns > baseline.touchingTurns
          || candidate.crossings > baseline.crossings
          || (candidate.bends >= baseline.bends && candidate.crossings > baseline.crossings - 2)) continue;
        if (straighten && (candidate.counterflows.length > baseline.counterflows.length || !clearsTurns(baseline, candidate))) continue;
        const gap = straighten ? 0 : undefined;
        const before = detachedFlowLabels(baseline.routes, gap);
        if ([...detachedFlowLabels(candidate.routes, gap)].some(flow => !before.has(flow))) continue;
        svg = next;
        baseline = candidate;
      } catch (error) {
        if (!layoutFailure(error)) throw error;
      }
    }
    return { svg, baseline };
  }
  try {
    let { svg, baseline, portPlan } = buildWithBypass(input.initialPlan ?? (initialChannels
      ? { mode: 'separate', channels: initialChannels } : { mode: 'default' }));
    // A centered grid is a complete port assignment. Trying different
    // channels here would discard its lanes before fitting the captions.
    if (!automaticShowcase || !baseline.routes || portPlan.mode === 'centered'
      || dataflow.nodes.some(node => node.height !== undefined || node.yOffset !== undefined)) return svg;
    // Compare completed scenes. A failed caption proposal must not undo
    // a crossing reduction already achieved in the same gap.
    function consider({ channels, detached, splitCorners, exchanges, turn, crossing } = {}) {
      try {
        const { svg: paired, baseline: candidate, portPlan: plan } = buildWithBypass(crossing
          ? { ...portPlan, mode: 'separate', channels: crossing }
          : { mode: 'separate', channels, splitCorners, exchanges, turn });
        // Corner clearance is a tie-breaker. Keep the row and crossing
        // decisions made by the previous passes.
        if (splitCorners && (candidate.touchingTurns >= baseline.touchingTurns
          || candidate.crossings !== baseline.crossings || candidate.bends !== baseline.bends)) return;
        const corridorChange = sharedCorridorCount(candidate) - sharedCorridorCount(baseline);
        if (corridorChange > 0) return;
        const improved = candidate.bends < baseline.bends || candidate.crossings < baseline.crossings
          || candidate.mergedTurns < baseline.mergedTurns || corridorChange < 0;
        if (exchanges && candidate.touchingTurns > baseline.touchingTurns) return;
        if (detached) {
          const next = detachedFlowLabels(candidate.routes);
          if ([...next].some(flow => !detached.has(flow))) return;
          if (!splitCorners && next.size >= detached.size && !(exchanges && improved)) return;
        }
        if (fits(candidate, baseline, crossing) && candidate.crossings <= baseline.crossings
          && [...candidate.routes].every(([flow, route]) => !hasPinnedFlowGeometry(flow)
            || JSON.stringify(route.points) === JSON.stringify(baseline.routes.get(flow).points))
          && candidate.mergedTurns <= baseline.mergedTurns
          && (detached || improved)) {
          // Compare the shorter diagonal before selecting a row order.
          // Keep labels on their own side of the crossing.
          let placement;
          if (crossing) {
            if (candidate.bends >= baseline.bends || candidate.touchingTurns > baseline.touchingTurns
              || !clearsTurns(baseline, candidate)) return;
            placement = candidate.finishLabels(detachedFlowLabels(candidate.routes, 0), crossing);
            if (detachedFlowLabels(candidate.routes, 0).size) return;
          }
          portPlan = plan;
          svg = placement ? { ...paired, ...placement } : paired;
          baseline = candidate;
        }
      } catch (error) {
        if (!layoutFailure(error)) throw error;
      }
    }
    // Sending to one peer and receiving from another can share a shaft
    // without triggering the fan or round-trip checks.
    if (baseline.contested || baseline.mergedTurns || sharedCorridorCount(baseline)) consider();
    if (baseline.crossings && baseline.bends >= 4) {
      const { channelProbe } = input;
      const prior = baseline;
      const channels = interRowChannels(dataflow, prior, { stageOnly: channelProbe?.stageOnly });
      if (channels.size) consider({ channels });
      // Only repeat row selection if the wider match actually changed a plan.
      if (channelProbe && !channelProbe.stageOnly && !channelProbe.used && baseline !== prior) {
        const local = interRowChannels(dataflow, prior, { stageOnly: true });
        channelProbe.used = channels.size !== local.size || [...channels.keys()].some(flow => !local.has(flow));
      }
      const crossing = automaticTracks && crossingChannel(baseline, portPlan.channels);
      if (crossing) consider({ crossing });
    }
    function finishRoutes() {
      // Opposing branches can push a same-row transfer into two different
      // port slots. Try the free row gaps before reserving caption rails.
      if (automaticTracks && !baseline.crossings && !portPlan.channels?.size && baseline.bends >= 4) {
        const jogs = new Set();
        for (const [flow, { points }] of baseline.routes) {
          if (points.length === 4 && points[1][0] === points[2][0]
            && baseline.boxes.get(flow.from).cy === baseline.boxes.get(flow.to).cy) jogs.add(flow);
        }
        if (jogs.size) {
          const channels = interRowChannels(dataflow, baseline, { detached: jogs });
          if (channels.size) consider({ channels });
        }
      }
      const initial = baseline;
      const detached = detachedFlowLabels(baseline.routes);
      if (detached.size) {
        const channels = interRowChannels(dataflow, baseline, { detached, previous: portPlan.channels });
        if (channels.size > (portPlan.channels?.size ?? 0)) consider({ channels, detached });
        // Two diagonals can flank the same caption. If moving both
        // crosses a longer transfer, try freeing just one side.
        if (automaticTracks && baseline === initial && !baseline.crossings && channels.size === 2 && !portPlan.channels?.size) {
          for (const item of channels) {
            consider({ channels: new Map([item]), detached });
            if (baseline !== initial) break;
          }
        }
      }
      if (baseline.touchingTurns) {
        consider({ channels: portPlan.channels, detached: detachedFlowLabels(baseline.routes), splitCorners: true });
      }
      // Retry only after choosing rows. Changing the initial label anchors
      // during row selection can displace an otherwise clear arrangement.
      const remaining = baseline === initial ? detached : detachedFlowLabels(baseline.routes);
      const exchanges = crowdedExchanges(dataflow, baseline.routes, remaining);
      if (exchanges.size || baseline.mergedTurns) {
        consider({ channels: portPlan.channels, detached: remaining, exchanges });
      }
      // Compare paired channels with a fully routed baseline. A single
      // terminal adjustment can already eliminate several crossings.
      ({ svg, baseline } = finishTerminals(svg, baseline, portPlan));
      if (baseline.bends >= 4 && (baseline.crossings || baseline.contested || baseline.mergedTurns)) {
        const turn = diagonalExchange(dataflow, baseline.routes);
        if (turn) {
          const channels = new Map(portPlan.channels);
          channels.delete(turn.out);
          channels.delete(turn.back);
          consider({ channels, detached: detachedFlowLabels(baseline.routes), exchanges, turn });
        }
      }
      if (baseline.counterflows.length) {
        ({ svg, baseline, portPlan } = separateCounterflows({ svg, baseline, portPlan, exchanges, buildWithBypass, attempt, fits }));
      }
      const finalDetached = baseline === initial ? detached : detachedFlowLabels(baseline.routes);
      // At an isolated crossing a plate can be close to both shafts.
      // Try a label-only move for that pair without reopening routing.
      const labels = !finalDetached.size && automaticTracks && baseline.crossings === 1 && baseline.rowPlan
        ? new Set([...detachedFlowLabels(baseline.routes, 0)].filter(flow => baseline.rowPlan.crossedFlows.has(flow)))
        : finalDetached;
      if (!labels.size) return svg;
      const placement = baseline.finishLabels(labels);
      const finished = placement ? { ...svg, ...placement } : svg;
      if (!finalDetached.size || !baseline.crossings) return finished;
      const pending = placement ? detachedFlowLabels(baseline.routes) : finalDetached;
      let attempts = 0;
      for (const proposal of captionBypasses(pending, baseline.routes)) {
        if (++attempts > 4) break;
        try {
          const candidate = {};
          const next = attempt(portPlan, { ...proposal, baseline }, candidate);
          if (!next || !fits(candidate, baseline) || candidate.height > baseline.height
            || candidate.touchingTurns > baseline.touchingTurns || candidate.mergedTurns > baseline.mergedTurns
            || [...candidate.crossedPairs].some(([pair, count]) => count > (baseline.crossedPairs.get(pair) ?? 0))) continue;
          const unresolved = detachedFlowLabels(candidate.routes);
          if (unresolved.size < pending.size && [...unresolved].every(flow => pending.has(flow))) {
            baseline = candidate;
            return next;
          }
        } catch (error) {
          if (!layoutFailure(error)) throw error;
        }
      }
      return finished;
    }
    function finishRouting() {
      const result = finishRoutes();
      // Try a tighter bundle only on the final grid. Changing the pitch
      // during row selection can move crossings or displace a good caption.
      function splitFans(verified) {
        if (!automaticTracks || !baseline.mergedTurns) return;
        try {
          const { svg: next, baseline: candidate } = buildWithBypass({ ...portPlan, mode: 'compact' });
          if (!next || candidate.mergedTurns >= baseline.mergedTurns || candidate.touchingTurns > baseline.touchingTurns
            || candidate.counterflows.length > baseline.counterflows.length || candidate.crossings > baseline.crossings
            || !fits(candidate, baseline) || next.distance > result.distance
            || sharedCorridorCount(candidate) >= sharedCorridorCount(baseline) || !clearsTurns(baseline, candidate)) return;
          const loose = detachedFlowLabels(candidate.routes, 0);
          const placement = loose.size && candidate.finishLabels(loose);
          if (loose.size && (!placement || detachedFlowLabels(candidate.routes, 0).size)) return;
          const scene = placement ? { ...next, ...placement } : next;
          if (verified(scene)) return scene;
        } catch (error) {
          if (!layoutFailure(error)) throw error;
        }
      }
      if (![...baseline.routes.values()].some(route => route.bends >= 4)) {
        return automaticTracks && baseline.mergedTurns ? { ...result, clearTracks: splitFans } : result;
      }
      function straighten(verified) {
        function direct(svg, routing) {
          const next = finishTerminals(svg, routing, portPlan, 'straight');
          if (next.svg !== svg && verified(next.svg)) return next.svg;
        }
        // Free one terminal before straightening a neighbouring bridge.
        // If the new corner fails validation, try the original slots.
        let attempts = 0;
        for (const option of baseline.cornerOptions()) {
          if (++attempts > 4) break;
          const candidate = {};
          try {
            const corner = attempt(portPlan, { ...option, baseline }, candidate);
            if (!corner || candidate.width > baseline.width || candidate.height > baseline.height + 24
              || candidate.touchingTurns > baseline.touchingTurns || !clearsTurns(baseline, candidate, 2)) continue;
            const straight = direct(corner, candidate);
            if (straight) return straight;
            if (verified(corner)) return corner;
          } catch (error) {
            if (!layoutFailure(error)) throw error;
          }
        }
        const terminal = direct(result, baseline);
        if (terminal) return terminal;
        for (const plan of verticalReturnPlans(dataflow, baseline.routes, retryPairs, rowBypass)) {
          try {
            const { svg: next, baseline: candidate } = buildWithBypass({ ...portPlan, ...plan });
            if (!next || candidate.bends >= baseline.bends || candidate.crossings > baseline.crossings
              || candidate.touchingTurns > baseline.touchingTurns || candidate.mergedTurns > baseline.mergedTurns
              || !fits(candidate, baseline) || sharedCorridorCount(candidate) > sharedCorridorCount(baseline)
              || !clearsTurns(baseline, candidate)) continue;
            const previous = detachedFlowLabels(baseline.routes, 0);
            if ([...detachedFlowLabels(candidate.routes, 0)].every(flow => previous.has(flow)) && verified(next)) return next;
          } catch (error) {
            if (!layoutFailure(error)) throw error;
          }
        }
      }
      function clearTracks(verified) {
        if (!automaticTracks) return;
        const next = finishTerminals(result, baseline, portPlan, 'gap');
        if (next.svg !== result && verified(next.svg)) return next.svg;
        return clearCrowdedTracks(baseline, dataflow.stages.length - 1,
          (probe, capture) => attempt(portPlan, probe, capture), verified) ?? splitFans(verified);
      }
      return { ...result, straighten, clearTracks };
    }
    return compareRows ? { ...svg, finishRouting } : finishRouting();
  } catch (initial) {
    if (!layoutFailure(initial)) throw initial;
    const retries = [{ mode: 'rebalance' }];
    if (automaticShowcase && !compareRows && !dataflow.flows.some(hasPinnedFlowGeometry)
      && !dataflow.nodes.some(node => node.height !== undefined || node.yOffset !== undefined)) {
      const turn = diagonalExchange(dataflow);
      if (turn) retries.push({ mode: 'separate', turn });
    }
    for (const plan of retries) {
      try {
        const { svg: recovered } = buildWithBypass(plan);
        if (recovered !== null) return recovered;
      } catch (error) {
        // A failed geometry proposal leaves the original actionable diagnosis.
        if (!layoutFailure(error)) throw error;
      }
    }
    throw initial;
  }
}
