import { withIsolatedDiagnosticRecording, rendererFailure } from '../shared/diagnostics.mjs';
import { rendererEnv } from '../shared/renderer-context.mjs';
import { addEndpointSideRepair, canProbeSceneRepairs } from '../shared/reference-repair.mjs';

import { assignMissingStageRows, layout, layoutFailure, measureDataflow, rowTops, stageX, flowStrokeWidth, portSpan } from './dataflow-layout.mjs';

import { createDataflowRepairs, nodeEditPreservesLabels } from './dataflow-repairs.mjs';
import { createDataflowRouting } from './dataflow-routing.mjs';
import { createDataflowValidation } from './dataflow-validation.mjs';
import { createDataflowLabels } from './dataflow-labels.mjs';
import { createDataflowOutput } from './dataflow-svg.mjs';
import { createDataflowProposals, labelEditFits } from './dataflow-proposals.mjs';
import { hasPinnedFlowGeometry } from './joint-label-routing.mjs';

import { asArray, anchor, segmentIntersectsRect, routeHonorsEndpointSides, normalizeRoutePoints, legacyDefaultFromSide as defaultFromSide, legacyDefaultToSide as defaultToSide } from '../shared/geometry.mjs';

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
  try {
    return eligible
      ? withIsolatedDiagnosticRecording(() => compileDataflowScene(options), { capture: true }).svg
      : compileDataflowScene(options).svg;
  } catch (error) {
    if (layoutFailure(error)) {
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

function compileDataflowScene({ verifyRenderedSvg, discoverFixes = true, measureNodeEditGeometry = false, ...options }) {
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
  if (!nodes.some(node => node.row === undefined)) return compileAtRows(compilation, geometry);
  const { baseline, ordered } = assignMissingStageRows(options.dataflow, geometry, {
    verifyPlacement: discoverFixes ? (index, edit) => {
      const next = compileNodeEdit(index, edit, options.qualityProfile === 'showcase');
      return Boolean(next && nodeEditPreservesLabels(null, next));
    } : null,
  });
  const eligibleSpread = geometry.automaticShowcase && Boolean(verifyRenderedSvg) && nodes.length <= 24
    && options.dataflow.flows.length <= 32 && nodes.every(node => node.row === undefined && node.yOffset === undefined)
    && !options.dataflow.flows.some(hasPinnedFlowGeometry) && !Array.isArray(options.dataflow.meta?.viewBox);
  const compile = (rows, compareRows = Boolean(ordered)) => compileAtRows({
    ...compilation, measureSpreadLegend: eligibleSpread, dataflow: { ...options.dataflow, nodes: rows },
  }, geometry, compareRows);
  try {
    return compileInferredRows(baseline, ordered, compile);
  } catch (failure) {
    if (!eligibleSpread || !layoutFailure(failure)) throw failure;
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
    const candidate = withIsolatedDiagnosticRecording(() => {
      try {
        const result = compile(spread, true);
        if ((!failure.visibleLegend || result.svg.includes(' data-legend=""'))
          && verifyRenderedSvg(result.svg, options.dataflow, { complete: true })) return result;
      } catch (error) {
        // A failed speculative layout leaves the original diagnostic intact.
        if (!layoutFailure(error)) throw error;
      }
      return null;
    });
    if (candidate) return candidate;
    throw failure;
  }
}

function compileInferredRows(baseline, ordered, compile) {
  if (!ordered) return compile(baseline);
  let original, diagnostic;
  try {
    original = compile(baseline);
    if (!original.adjacentCrossings) return original;
  } catch (error) {
    if (!layoutFailure(error)) throw error;
    diagnostic = error;
  }
  try {
    const candidate = compile(ordered);
    if (!original || (candidate.adjacentCrossings < original.adjacentCrossings
      && candidate.crossings <= original.crossings
      && candidate.budget.routesOverSuggestedBends <= original.budget.routesOverSuggestedBends
      && candidate.budget.maxStretch <= original.budget.maxStretch + 0.0001)) return candidate;
  } catch (error) {
    if (!layoutFailure(error)) throw error;
    if (!original) throw diagnostic;
  }
  return original;
}

function compileAtRows({
  dataflow, template, sourceEvidence, qualityProfile, discoverFixes, verifyNodeRowEdit, verifyLabelEdit, measureNodeEditGeometry,
  measurePresentationEdit, measureSpreadLegend,
}, geometry, compareRows = false) {
  const { automaticShowcase, initialViewBox, contextFontMinimum, measureNode } = geometry;
  function build(rebalancePorts, probe = null, capture = null) {
    // Mirrors the authored minimum in schemas/dataflow.schema.json: a repair that
    // would need a node shorter than the schema allows cannot be offered.
    const minimumNodeHeight = 36;
    const viewBox = [...initialViewBox];

    function stageFrame(stage, index) {
      return {
        id: index,
        label: stage.label,
        kind: 'stage',
        x: stageX(index) - layout.stageW / 2,
        y: layout.stageY,
        width: layout.stageW,
        height: viewBox[1] - layout.stageY - layout.stageBottomPad,
        radius: 10,
      };
    }

    const nodes = new Map(asArray(dataflow.nodes).map((node) => [node.id, measureNode(node)]));
    const automaticSourceSides = new Map();
    // Move one outgoing arrow off a crowded mixed side when its
    // perpendicular exit has capacity and reaches the target with a clear corner.

    if (automaticShowcase && rebalancePorts) {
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

    if (rebalancePorts && !automaticSourceSides.size) return null;
    const routing = createDataflowRouting({ dataflow, nodes, viewBox, automaticShowcase, rebalancePorts, probe,
      getAutomaticSourceSides: () => automaticSourceSides, stageFrame });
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
      dataflow, nodes, viewBox, automaticShowcase, probe, stageFrame, verifyNodeRowEdit, pathFor, flowSides,
      automaticPorts, routable, intersectionCount, readingCost, intrudesNode,
      sharesCorridor, crossingFlows, supportsAutomaticCrossover, resolvedCrossoverFlows,
      crosses, related, unrelated, length, foldsBack, compactCorridors, pathCache,
    });
    const { labelPoint, resolvedLabelPoints, resolvedLabelRects, compositionFrames } = labelState;
    const output = createDataflowOutput({
      dataflow, nodes, viewBox, qualityProfile, contextFontMinimum, sourceEvidence, compositionFrames,
      pathFor, flowSides, resolvedCrossoverFlows, resolvedLabelPoints, resolvedLabelRects,
      labelPoint, nodeSteps, automaticPorts,
    });
    const { renderSvg, ensureAutoLegendFits, legendEntries, legendLayout, flowLabelMask, flowMarkerId, changeReview, changeMarkers, measureStageHeader } = output;
    let nodeEditGeometry;
    const registerNodeEditGeometry = (measure) => { nodeEditGeometry = measure; };
    const validation = createDataflowValidation({
      dataflow, nodes, viewBox, qualityProfile, contextFontMinimum, minimumNodeHeight,
      verifyNodeRowEdit, verifyLabelEdit, getNodeEditGeometry: () => nodeEditGeometry, measureStageHeader, pathFor, flowSides,
      resolvedCrossoverFlows, getResolvedLabelRects: () => resolvedLabelRects,
      getCompositionFrames: () => compositionFrames,
    });
    return createDataflowProposals({
      dataflow, nodes, viewBox, probe, capture, automaticShowcase, verifyNodeRowEdit, measurePresentationEdit,
      measureSpreadLegend, discoverFixes, measureNodeEditGeometry, compareRows, getValidation: () => validation, template, qualityProfile,
      registerNodeEditGeometry, ensureAutoLegendFits, legendEntries, legendLayout, renderSvg, pathFor, flowSides,
      automaticPorts, pathCache, routable, intersectionCount, length, intrudesNode,
      resolvedLabelRects, resolvedLabelPoints, resolvedCrossoverFlows, compositionFrames,
      flowLabelMask, flowMarkerId, labelPoint, nodeSteps, changeMarkers,
    });
  }

  function attempt(rebalancePorts, probe, capture) {
    return withIsolatedDiagnosticRecording(() => {
      try { return build(rebalancePorts, probe, capture); }
      catch (error) {
        if (error?.archifyDiagnostics) error.archifyDiagnostics = rendererFailure(error).diagnostics;
        throw error;
      }
    }, { capture: Boolean(template && discoverFixes) });
  }

  function buildWithBypass(rebalancePorts) {
    let baseline = {};
    let svg = attempt(rebalancePorts, null, baseline);
    const tryOptions = (options, withinCrossingBudget) => {
      for (const proposal of options ?? []) {
        const candidate = {};
        try {
          const proposalSvg = attempt(rebalancePorts, { ...proposal, baseline }, candidate);
          if (proposalSvg === null) continue;
          const before = baseline.routes.get(proposal.flow), after = candidate.routes.get(proposal.flow);
          if (candidate.width <= baseline.width && candidate.height <= baseline.height + 36
            && [...candidate.routes].every(([flow, route]) => route.bends <= baseline.routes.get(flow).bends
              && route.stretch <= Math.max(1.35, baseline.routes.get(flow).stretch) + 0.0001)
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
    return svg;
  }
  try {
    return buildWithBypass(false);
  } catch (initial) {
    if (!layoutFailure(initial)) throw initial;
    try {
      const recovered = buildWithBypass(true);
      if (recovered !== null) return recovered;
    } catch (error) {
      // A failed geometry proposal leaves the original actionable diagnosis.
      // Unexpected implementation errors still escape with their own stack.
      if (!layoutFailure(error)) throw error;
    }
    throw initial;
  }
}
