#!/usr/bin/env node

import fs from 'node:fs';
import { decodeHtmlAttr, decodeHtmlText, findExplainerMarkup, checkExplainerHtml, scanDomDiagramMarkup } from '../explainer/check.mjs';
import { analyzeSvgPath, isDiagonalSegment } from '../renderers/shared/svg-path-analysis.mjs';
import { drawnPathRectClearance, prepareCrossingPath, visibleCrossings } from '../renderers/shared/route-crossings.mjs';
import { arrowheadMarkerDefinitions, arrowheadTriangle, markerApproach, maskCoversArrowhead } from '../renderers/shared/arrowhead.mjs';
import {
  decodeNumericReferences, endOfTag, htmlSvgAttrEntries, isSelfClosingTag, parseAttrs, parseHtmlSvgAttrs,
  parseSvgLength, svgTagsWithViewports, walkHtmlTags, HTML_VOID_ELEMENTS, SVG_HTML_INTEGRATION_POINTS, SVG_TAG_TOKEN,
} from '../renderers/shared/svg-tags.mjs';
import { textUnits } from '../renderers/shared/utils.mjs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sameEntry } from '../renderers/shared/path-semantics.mjs';
import { collectAmbiguousCorridors, collectArrowheadCollisions, collectBorderRuns, collectLabelCanvasOverflow, collectLabelRouteClearance, collectRouteRhythmIssues, describeLabelCanvasOverflow, formatRect, forwardCollinearAnalysisSegments, minimumLabelRouteClearance, normalizeRoutePoints, opposingAxisOverlap, polylineSegments, routeBudgetMetrics } from '../renderers/shared/geometry.mjs';
import {
  DESKTOP_READABILITY_VIEWPORT,
  DESKTOP_READER_DIAGRAM_WIDTH,
  DECLARED_WIDE_READER_CONTRACT,
  declaredWideReadabilityBudget,
  MIN_PROJECTED_NODE_TEXT_PX,
  describeFixedWidthOverflow,
  predictedFixedWidthOverflow,
  projectedNodeTextPx,
} from '../renderers/shared/desktop-readability.mjs';

const DEFAULT_MAX_CROSSING_PAIR_CHECKS = 50_000;
const DEFAULT_MAX_CROSSING_SEGMENT_PAIR_CHECKS = 3_000_000;

const NON_FINITE_TOKEN = /\b(?:NaN|undefined|Infinity)\b/;
const RELATIONSHIP_CLASSES = new Set(['a-default', 'a-emphasis', 'a-security', 'a-dashed']);
const NUMERIC_ATTRS = new Set([
  'x', 'y', 'x1', 'y1', 'x2', 'y2', 'dx', 'dy', 'cx', 'cy', 'r', 'rx', 'ry', 'fx', 'fy',
  'fr', 'width', 'height', 'd', 'points', 'pathlength', 'transform', 'viewbox', 'offset',
  'opacity', 'fill-opacity', 'flood-opacity', 'stop-opacity', 'stroke-opacity', 'font-size',
  'font-size-adjust', 'font-weight', 'letter-spacing', 'word-spacing', 'kerning', 'stroke-width',
  'stroke-dasharray', 'stroke-dashoffset', 'stroke-miterlimit', 'textlength', 'startoffset',
  'rotate', 'markerwidth', 'markerheight', 'refx', 'refy', 'orient', 'patterntransform',
  'gradienttransform', 'filterres', 'stddeviation', 'basefrequency', 'numoctaves', 'seed',
  'surfacescale', 'diffuseconstant', 'specularconstant', 'specularexponent',
  'limitingconeangle', 'azimuth', 'elevation', 'pointsatx', 'pointsaty', 'pointsatz',
  'kernelmatrix', 'order', 'divisor', 'bias', 'targetx', 'targety', 'kernelunitlength',
  'scale', 'radius', 'k1', 'k2', 'k3', 'k4', 'tablevalues', 'slope', 'intercept',
  'amplitude', 'exponent',
]);
const ELEMENT_NUMERIC_ATTRS = new Map([
  ['fecolormatrix', new Set(['values'])],
  ['fepointlight', new Set(['z'])],
  ['fespotlight', new Set(['z'])],
]);

// The root opener of a block: everything through the first '>' that sits
// outside a quoted attribute value, walked with the same value tracking as
// scanDiagramMarkup. A quoted-spans pattern cannot express that rule: a lone
// quote inside an unquoted value (data-note=x") opens a span there that
// swallows the rest of the tag, the match fails, and every root attribute
// (data-quality-profile included) is lost.
function svgRootTag(block) {
  const end = endOfTag(block, 0);
  return end >= 0 ? block.slice(0, end + 1) : '';
}

// Collect the SVGs outside templates, including the complete source of each
// root when it contains nested SVGs or HTML integration points.
function scanDiagramMarkup(source, { maxSvgBytes } = {}) {
  const blocks = [];
  const inertSpans = [];
  let openInertStart = -1;
  let incompleteRoot = false;
  let sawSelect = false;
  let sawSelectedContent = false;
  let headReaderMarkers = 0;
  let headReaderContract = null;
  let bodyReaderMarkers = 0;
  let bodyReaderContract = null;
  let svgDepth = 0;
  let start = -1;
  const extractSvgWithoutInert = (from, to) => {
    if (inertSpans.length === 0 && openInertStart === -1) return source.slice(from, to);
    let out = '';
    let cur = from;
    for (const [rs, re, escapeLt] of inertSpans) {
      if (rs >= cur && re <= to) {
        out += source.slice(cur, rs);
        if (escapeLt) out += source.slice(rs, re).replaceAll('<', '&lt;');
        cur = re;
      }
    }
    if (openInertStart >= cur && openInertStart <= to) {
      out += source.slice(cur, openInertStart);
      cur = to;
    }
    out += source.slice(cur, to);
    inertSpans.length = 0;
    openInertStart = -1;
    return out;
  };
  walkHtmlTags(source, {
    onOpen(context, parent, templateDepth, _noscriptDepth, shadowRoot) {
      if (templateDepth > 0) return;
      const { tag, ns, token, selfClosing, textEnd } = context;
      if (svgDepth > 0 && textEnd !== undefined && textEnd > context.end) {
        if (source.indexOf('<', context.end) !== -1 && source.indexOf('<', context.end) < textEnd) {
          inertSpans.push([context.end, textEnd, true]);
        }
        return;
      }
      if (svgDepth > 0 && ns === 'html' && tag === 'template' && !context.shadowTemplate) {
        context.inertBodyStart = context.end;
        openInertStart = context.end;
        return;
      }
      if (ns === 'html') {
        if (tag === 'select') sawSelect = true;
        else if (tag === 'selectedcontent') sawSelectedContent = true;
      }
      if (shadowRoot) return;
      if (tag === 'meta' && ns === 'html' && !parent?.inForeign) {
        const attrs = parseHtmlSvgAttrs(token);
        if (attrs.name !== undefined && decodeHtmlAttr(attrs.name) === 'archify-reader-contract') {
          const decodedContent = decodeHtmlAttr(attrs.content ?? '');
          if (context.inBody) {
            bodyReaderMarkers += 1;
            bodyReaderContract = decodedContent;
          } else {
            headReaderMarkers += 1;
            headReaderContract = decodedContent;
          }
        }
      }
      if (tag !== 'svg' || ns !== 'svg') return;
      if (selfClosing) {
        if (svgDepth === 0) blocks.push(token);
        return;
      }
      if (svgDepth === 0) start = context.start;
      context.trackedSvg = true;
      svgDepth += 1;
    },
    onDetachBody() {
      blocks.length = 0;
      inertSpans.length = 0;
      openInertStart = -1;
      incompleteRoot = false;
      sawSelect = false;
      sawSelectedContent = false;
      bodyReaderMarkers = 0;
      bodyReaderContract = null;
      svgDepth = 0;
      start = -1;
    },
    onClose(context, closingStart, end) {
      if (context.inertBodyStart !== undefined) {
        inertSpans.push([context.inertBodyStart, closingStart]);
        openInertStart = -1;
        return;
      }
      if (!context.trackedSvg) return;
      svgDepth -= 1;
      if (svgDepth !== 0 || start === -1) return;
      const explicitlyClosed = end > closingStart && /^<\/svg(?=[ \t\n\f\r/>])/i.test(source.slice(closingStart, end));
      if (!explicitlyClosed) incompleteRoot = true;
      blocks.push(extractSvgWithoutInert(start, end));
      start = -1;
      // Skip the remaining reader source when it has no SVG, meta, frameset, or selectedcontent tag.
      // Check at most once to keep a document with many roots linear.
      if (explicitlyClosed && blocks.length === 1 && !(sawSelect && sawSelectedContent)
        && !/<(?:svg|meta|frameset|select|selectedcontent)(?=[ \t\n\f\r/>])/i.test(source.slice(end))) {
        return false;
      }
    },
  });
  if (sawSelect && sawSelectedContent) {
    const {
      svgBlocks, incompleteRoot: domIncomplete, readerMarkers, readerContract,
      cloneBudgetExhausted, cloneLimitLine, svgSerializationExhausted, svgSerializationLimitLine, svgSerializationLimitBytes,
    } = scanDomDiagramMarkup(source, maxSvgBytes !== undefined ? { maxSvgBytes } : undefined);
    return {
      svgBlocks,
      incompleteRoot: domIncomplete,
      cloneBudgetExhausted,
      cloneLimitLine,
      svgSerializationExhausted,
      svgSerializationLimitLine,
      svgSerializationLimitBytes,
      readerContract: readerMarkers === 1 && readerContract === DECLARED_WIDE_READER_CONTRACT ? readerContract : null,
    };
  }
  if (svgDepth > 0 && start !== -1) {
    blocks.push(extractSvgWithoutInert(start, source.length));
    incompleteRoot = true;
  }
  const readerMarkers = headReaderMarkers + bodyReaderMarkers;
  const readerContract = bodyReaderMarkers > 0 ? bodyReaderContract : headReaderContract;
  return {
    svgBlocks: blocks,
    incompleteRoot,
    cloneBudgetExhausted: false,
    cloneLimitLine: 1,
    svgSerializationExhausted: false,
    svgSerializationLimitLine: 1,
    svgSerializationLimitBytes: null,
    readerContract: readerMarkers === 1 && readerContract === DECLARED_WIDE_READER_CONTRACT ? readerContract : null,
  };
}

export function checkRenderOutputHtml(html, { file = '<memory>', artifact, maxSvgBytes, broadPhase = true } = {}) {
  const markup = findExplainerMarkup(html);
  if (markup) return checkExplainerHtml(html, { file, artifact, markup });

  // Explicit budget overrides count all eligible pairs (including disjoint
  // pairs), preserving the diagnostic work-limit contract for callers.
  const prune = broadPhase && process.env.ARCHIFY_CHECK_MAX_CROSSING_PAIR_CHECKS === undefined
    && process.env.ARCHIFY_CHECK_MAX_CROSSING_SEGMENT_PAIR_CHECKS === undefined;
  const maxCrossingPairChecks = positiveIntegerEnvironment(
    'ARCHIFY_CHECK_MAX_CROSSING_PAIR_CHECKS',
    DEFAULT_MAX_CROSSING_PAIR_CHECKS,
  );
  const maxCrossingSegmentPairChecks = positiveIntegerEnvironment(
    'ARCHIFY_CHECK_MAX_CROSSING_SEGMENT_PAIR_CHECKS',
    DEFAULT_MAX_CROSSING_SEGMENT_PAIR_CHECKS,
  );

  const checks = [];
  const pathDiagnostics = [];
  const pathAnalyses = new Map();
  let layout;
  let composition = {
    schemaVersion: 1,
    profile: 'standard',
    status: 'pass',
    summary: { errors: 0, warnings: 0 },
    metrics: {
      rawCrossings: null,
      properCrossings: 0,
      resolvedCrossovers: 0,
      ambiguousCorridors: 0,
      containerBorderRuns: 0,
      labelRouteClearanceIssues: 0,
      minLabelRouteClearance: null,
      labelCanvasOverflowIssues: 0,
      maxBends: 0,
      routesOverSuggestedBends: 0,
      maxStretch: null,
      routesOverSuggestedStretch: 0,
      minSegmentPx: null,
      minInteriorSegmentPx: null,
      shortSegmentCount: 0,
      shortEndpointSegmentCount: 0,
      shortInteriorSegmentCount: 0,
      microSegmentCount: 0,
      desktopReadabilityIssues: 0,
      minProjectedNodeTextPx: null,
    },
    suggestedLimits: { bendsPerRelationship: 2, stretch: 1.35, segmentPx: 16, microSegmentPx: 8 },
    issues: [],
  };

  function addCheck(name, ok, details = []) {
    checks.push({ name, ok, details });
  }

  function inspectedPath(attrs, offset, pathIndex, role) {
    if (pathAnalyses.has(offset)) return pathAnalyses.get(offset);
    const result = analyzeSvgPath(decodeNumericReferences(attrs.d || ''));
    if (result.ok) {
      pathAnalyses.set(offset, result);
      return result;
    }
    const { code, ...evidence } = result.error;
    const id = attrs.id || attrs['data-edge-id'] || attrs['data-composition-frame-id'];
    pathDiagnostics.push({
      code,
      severity: 'error',
      message: `${role} path ${pathIndex}${id ? ` (${id})` : ''}: ${evidence.reason} at d offset ${evidence.tokenOffset}.`,
      subject: { role, pathIndex, ...(id ? { id } : {}) },
      evidence,
      supportedFixes: [code === 'artifact/svg-path-unsupported'
        ? 'regenerate the inspected relationship or frame using M/L/H/V/Q/Z commands'
        : 'correct the path data at the reported offset or regenerate it from the original diagram'],
    });
    const invalid = { ok: false, subpaths: [] };
    pathAnalyses.set(offset, invalid);
    return invalid;
  }

  const {
    svgBlocks, incompleteRoot, cloneBudgetExhausted, cloneLimitLine,
    svgSerializationExhausted, svgSerializationLimitLine, svgSerializationLimitBytes, readerContract,
  } = scanDiagramMarkup(html, { maxSvgBytes });
  if (cloneBudgetExhausted) {
    const budgetMessage = 'Selected-content cloning exceeded the static DOM inspection budget (100,000 nodes or 16 MiB).';
    const budgetFix = 'Reduce repeated <selectedcontent> targets or deeply populated <option> subtrees so the full DOM can be verified.';
    addCheck('dom_inspection_budget', false, [budgetMessage]);
    pathDiagnostics.push({
      code: 'artifact/dom-budget',
      severity: 'error',
      message: budgetMessage,
      subject: { input: file, line: cloneLimitLine, component: 'document' },
      evidence: { reason: budgetMessage, example: budgetFix },
      supportedFixes: [budgetFix],
    });
  }
  if (svgSerializationExhausted) {
    const limitLabel = svgSerializationLimitBytes === 64 * 1024 * 1024
      ? '64 MiB (67,108,864 bytes)'
      : `${svgSerializationLimitBytes} bytes`;
    const serMessage = `Effective <svg> markup exceeded the static serialization budget (${limitLabel}).`;
    const serFix = 'Trim oversized inline attributes, comments, or embedded payloads inside the <svg> root so the full diagram can be verified.';
    addCheck('svg_serialization_budget', false, [serMessage]);
    pathDiagnostics.push({
      code: 'artifact/svg-serialization-budget',
      severity: 'error',
      message: serMessage,
      subject: { input: file, line: svgSerializationLimitLine, component: 'svg' },
      evidence: { reason: serMessage, limitBytes: svgSerializationLimitBytes, example: serFix },
      supportedFixes: [serFix],
    });
  }
  addCheck(
    'single_svg',
    svgBlocks.length === 1 && !incompleteRoot,
    [svgBlocks.length === 1 && incompleteRoot
      ? 'found 1 <svg> block(s); root <svg> is not closed'
      : `found ${svgBlocks.length} <svg> block(s)`],
  );

  if (svgBlocks.length === 1 && !incompleteRoot && !svgSerializationExhausted) {
    const svg = svgBlocks[0];
    const svgRoot = svgRootTag(svg);
    const svgAttrs = parseHtmlSvgAttrs(svgRoot);
    if (/^[1-4]$/.test(svgAttrs['data-degradation-rung'])) {
      layout = { degradationRung: Number(svgAttrs['data-degradation-rung']),
        badgeCount: [...svg.matchAll(/\sdata-label-badge="/g)].length };
    }
    const choice = svgAttrs['data-layout-choice'];
    if (choice && choice.length < 16384) {
      try {
        const { strategy, candidates } = JSON.parse(decodeURIComponent(choice));
        if (typeof strategy === 'string' && Array.isArray(candidates)) {
          layout = { degradationRung: 0, badgeCount: 0, ...layout, strategy, candidates };
        }
      } catch { /* Optional layout telemetry never controls gate verdicts. */ }
    }
    const qualityProfile = svgAttrs['data-quality-profile'] || 'standard';
    const workflowV2 = svgAttrs['data-layout-contract'] === 'readable-v2';
    const qualityGatesEnforced = svgAttrs['data-quality-gates'] !== 'advisory';
    const nonFiniteAttrs = collectNonFiniteAttrs(svg);
    addCheck('finite_svg', nonFiniteAttrs.length === 0, nonFiniteAttrs);
    const legendStart = svg.indexOf('<!-- Legend -->');
    const beforeLegend = legendStart >= 0 ? svg.slice(0, legendStart) : svg;
    const legendFragment = legendStart < 0 ? null : svg.slice(legendStart);
    const desktopReadability = collectDesktopReadability(svgAttrs, beforeLegend, readerContract);
    const desktopReadabilityIssue = desktopReadability.issue;
    // The browser gate measures this later; the geometry is already certain here.
    const viewportHeightIssue = predictedFixedWidthOverflow({
      viewBoxWidth: viewBoxSize(svgAttrs)[0],
      viewBoxHeight: viewBoxSize(svgAttrs)[1],
      readerFit: svgAttrs['data-reader-fit'] || null,
      diagramType: svgAttrs['data-diagram-type'] || null,
    });
    const architecture = svgAttrs['data-diagram-type'] === 'architecture' || svgAttrs['data-reader-primary-text'] === '14';
    // Dataflow exports identify their SVG with the stream choreography marker.
    const dataflow = svgAttrs['data-motion-choreography'] === 'stream';
    const { arrows, drawn, incomplete } = collectArrows(beforeLegend, {
      useActualPoints: workflowV2, dataflow, inspectedPath,
    });
    const diagonal = arrows.flatMap((arrow) => diagonalStraightSegments(arrow).map((segment) => ({ arrow, ...segment })));
    addCheck(
      'orthogonal_arrows',
      diagonal.length === 0,
      diagonal.map(({ arrow, segmentIndex }) => `${arrow.kind} ${arrow.index} segment ${segmentIndex + 1}: expected an orthogonal segment or an explicitly authored direct straight route; ${arrow.raw}`),
    );
    const crossingAnalysis = collectRelationshipCrossings(
      arrows,
      workflowV2,
      maxCrossingPairChecks,
      maxCrossingSegmentPairChecks,
      architecture, prune,
    );
    const crossingBudgetFailure = crossingAnalysis.exhausted
      ? crossingBudgetDetail(crossingAnalysis, maxCrossingPairChecks, maxCrossingSegmentPairChecks)
      : null;
    const measuredRelationshipCrossings = crossingAnalysis.crossings;
    const resolvedCrossovers = measuredRelationshipCrossings.filter((hit) => (
      hit.left.crossoverHalo && hit.right.crossoverHalo
    ));
    const relationshipCrossings = measuredRelationshipCrossings.filter((hit) => (
      !hit.left.crossoverHalo || !hit.right.crossoverHalo
    ));
    const raw = crossingAnalysis.exhausted || pathDiagnostics.length || incomplete ? null
      : architecture && drawn.length === arrows.length && measuredRelationshipCrossings.length === 0
        ? { pairs: [], count: 0 }
        : measureDrawnCrossings(drawn, maxCrossingPairChecks, maxCrossingSegmentPairChecks, prune);
    const crossingRecord = crossingRecords(drawn, maxCrossingSegmentPairChecks);
    const flows = dataflow && raw ? drawnFlowOverlaps(arrows, maxCrossingSegmentPairChecks) : null;
    const { frames: compositionFrames, frameLabels } = collectCompositionFrames(beforeLegend, inspectedPath);
    const containerBorderRuns = collectBorderRuns({
      routedRelations: arrows
        .filter((arrow) => arrow.from && arrow.to && arrow.borderSegments.length)
        .map((arrow) => ({
          relation: arrow,
          relationIndex: arrow.index,
          segments: arrow.borderSegments,
        })),
      frames: compositionFrames,
    });
    const routes = paths => paths
      .filter((arrow) => arrow.from && arrow.to && arrow.routeSubpaths.some(points => points.length > 1))
      .map((arrow) => ({ relation: arrow, relationIndex: arrow.index, points: arrow.routePoints }));
    const routedRelationships = routes(arrows);
    const reviewRoutes = drawn.length === arrows.length ? routedRelationships : routes(drawn);
    const { nodeRects, transformedGroup } = svgAttrs.transform
      ? { nodeRects: [], transformedGroup: true } : collectNodeGeometry(beforeLegend);
    const routeMetrics = subpathBudgetMetrics(reviewRoutes);
    // Architecture marks only one of its two Reader fits with its type.
    const crowdedSides = architecture ? crowdedNodeSides(arrows, nodeRects) : [];
    const routeRhythmIssues = subpathRhythmIssues(routedRelationships);
    const ambiguousCorridors = subpathCorridors({
      routedRelations: routedRelationships,
      includeSharedEndpoints: (left, right) => workflowV2 || (left.independentPorts && right.independentPorts),
      allowShortWorkflowTrunks: workflowV2,
      includeSharedEndpointCounterflow: (left, right) => left.automaticWorkflowRoute && right.automaticWorkflowRoute,
    });
    const arrowheadCollisions = collectArrowheadCollisions({
      routedRelations: routedRelationships.filter((entry) => workflowV2 || entry.relation.independentPorts)
        .flatMap(entry => routeParts(entry).filter(part => part.targetEndpoint)),
      allowShortWorkflowTrunks: workflowV2,
    });
    const cardinalityPorts = svgAttrs['data-erd-ui'] ? coincidentCardinalityPorts(arrows) : [];
    const relationshipLabels = collectRelationshipLabelMasks(beforeLegend, arrows);
    const labelArrowheadMasks = architecture || workflowV2
      ? collectLabelArrowheadMasks([...relationshipLabels, ...frameLabels], arrows, svg) : [];
    const frameTitleMasks = architecture ? coveredFrameRoutes(frameLabels, arrows) : [];
    const labelOwnership = architecture ? collectLabelOwnership(relationshipLabels, arrows) : [];
    const leadingSpace = collectArchitectureLeadingSpace({
      svgAttrs, fragment: beforeLegend, nodeRects, transformedGroup, frames: compositionFrames,
      arrows, labels: relationshipLabels, frameLabels,
    });
    const sequenceColumnSpace = collectSequenceColumnSpace({ svgAttrs, fragment: beforeLegend, nodeRects, arrows });
    const sequenceNoteBorders = collectSequenceNoteBorders({
      svgAttrs, fragment: beforeLegend, legendFragment, frames: compositionFrames, arrows,
    });
    const labelClearanceThreshold = qualityProfile === 'showcase' ? 4 : 2;
    const labelRouteMeasurements = subpathLabelClearance({
      labels: relationshipLabels,
      routedRelations: arrows.map((arrow) => ({ relation: arrow, relationIndex: arrow.index, points: arrow.routePoints })),
      threshold: Number.MAX_VALUE,
    });
    const labelRouteClearance = subpathLabelClearance({
      labels: relationshipLabels,
      routedRelations: arrows.map((arrow) => ({ relation: arrow, relationIndex: arrow.index, points: arrow.routePoints })),
      threshold: labelClearanceThreshold,
    });
    // The renderers bound their own label rects, but `check` also re-measures an
    // artifact it did not produce; see collectLabelCanvasOverflow in
    // shared/geometry.mjs.
    const labelCanvasOverflow = collectLabelCanvasOverflow({
      labels: relationshipLabels,
      viewBox: viewBoxRect(svgAttrs),
    });
    const crossingIsError = qualityProfile === 'showcase';
    const corridorIsError = qualityProfile === 'showcase';
    const rhythmIsError = qualityProfile === 'showcase';
    const labelClearanceIsError = qualityProfile === 'showcase';
    const labelContainmentIsError = qualityProfile === 'showcase';
    const desktopReadabilityIsError = qualityProfile === 'showcase';
    // Certain geometry, but new: surface it as evidence first (CONTRIBUTING.md#product-and-compatibility-contracts).
    const viewportHeightIsError = false;
    const compositionErrors = (crossingAnalysis.exhausted ? 1 : 0)
      + (qualityGatesEnforced ? containerBorderRuns.length : 0)
      + (crossingIsError ? relationshipCrossings.length : 0)
      + (corridorIsError ? ambiguousCorridors.length + arrowheadCollisions.length : 0)
      + (labelClearanceIsError ? labelRouteClearance.length : 0)
      + (labelContainmentIsError ? labelCanvasOverflow.length : 0)
      + (rhythmIsError ? routeRhythmIssues.length : 0)
      + (desktopReadabilityIsError && desktopReadabilityIssue ? 1 : 0)
      + (viewportHeightIsError && viewportHeightIssue ? 1 : 0);
    const compositionWarnings = (qualityGatesEnforced ? 0 : containerBorderRuns.length)
      + (crossingIsError ? 0 : relationshipCrossings.length)
      + (corridorIsError ? 0 : ambiguousCorridors.length + arrowheadCollisions.length)
      + (labelClearanceIsError ? 0 : labelRouteClearance.length)
      + (labelContainmentIsError ? 0 : labelCanvasOverflow.length)
      + (rhythmIsError ? 0 : routeRhythmIssues.length)
      + (desktopReadabilityIsError || !desktopReadabilityIssue ? 0 : 1)
      + (viewportHeightIsError || !viewportHeightIssue ? 0 : 1);
    composition = {
      schemaVersion: 1,
      profile: qualityProfile,
      status: compositionErrors ? 'fail' : 'pass',
      summary: {
        errors: compositionErrors,
        warnings: compositionWarnings,
      },
      metrics: {
        rawCrossings: raw?.count ?? null,
        ...(dataflow ? { counterflowPairs: flows?.counterflows.length ?? null, sharedFlowPairs: flows?.shared.length ?? null } : {}),
        properCrossingPairs: measuredRelationshipCrossings.length,
        properCrossings: relationshipCrossings.length,
        resolvedCrossovers: resolvedCrossovers.length,
        ambiguousCorridors: ambiguousCorridors.length,
        arrowheadCollisions: arrowheadCollisions.length,
        ...(labelArrowheadMasks.length ? { arrowheadMasks: labelArrowheadMasks.length } : {}),
        ...(frameTitleMasks.length ? { frameTitleMasks: frameTitleMasks.length } : {}),
        ...(cardinalityPorts.length ? { coincidentCardinalityPorts: cardinalityPorts.length } : {}),
        containerBorderRuns: containerBorderRuns.length,
        labelRouteClearanceIssues: labelRouteClearance.length,
        labelCanvasOverflowIssues: labelCanvasOverflow.length,
        minLabelRouteClearance: minimumLabelRouteClearance(labelRouteMeasurements),
        desktopReadabilityIssues: desktopReadabilityIssue ? 1 : 0,
        viewportHeightIssues: viewportHeightIssue ? 1 : 0,
        minProjectedNodeTextPx: desktopReadability.evidence.minimumProjectedTextPx,
        ...roundedRouteMetrics(routeMetrics),
      },
      suggestedLimits: { bendsPerRelationship: 2, stretch: 1.35, segmentPx: 16, microSegmentPx: 8 },
      // Perceptual review needs the affected relationships, not just a total.
      // These are review evidence, not new pass/fail thresholds: a short, clear
      // crossover can be preferable to a long crossing-free detour.
      routeReview: {
        ...(flows?.counterflows.length ? { counterflows: flows.counterflows } : {}),
        ...(flows?.shared.length ? { sharedFlows: flows.shared } : {}),
        ...(frameTitleMasks.length ? { frameTitleMasks } : {}),
        crossings: (raw?.pairs ?? resolvedCrossovers).map((hit) => {
          const shared = [hit.left.from, hit.left.to].find((id) => id && (id === hit.right.from || id === hit.right.to));
          return {
            left: crossingRecord(hit.left, hit.point),
            right: crossingRecord(hit.right, hit.point),
            point: hit.point,
            ...(hit.count > 1 ? { count: hit.count } : {}),
            ...(shared ? { sharedNode: shared } : {}),
          };
        }),
        ...(crowdedSides.length ? { crowdedSides } : {}),
        ...(cardinalityPorts.length ? { coincidentCardinalityPorts: cardinalityPorts } : {}),
        detours: reviewRoutes.flatMap((entry) => {
          const metrics = subpathBudgetMetrics([entry]);
          const blockers = directCorridorBlockers(entry.relation, nodeRects);
          return metrics.routesOverSuggestedBends || metrics.routesOverSuggestedStretch ? [{
            relationship: relationshipRecord(entry.relation),
            bends: metrics.maxBends,
            stretch: metrics.maxStretch == null ? null : Math.round(metrics.maxStretch * 1000) / 1000,
            ...(blockers.length ? { directCorridorBlockers: blockers } : {}),
          }] : [];
        }),
      },
      leadingSpace,
      ...(sequenceColumnSpace ? { sequenceColumnSpace } : {}),
      ...(sequenceNoteBorders.length ? { sequenceNoteBorders } : {}),
      desktopReadability: desktopReadability.evidence,
      issues: [
        ...labelArrowheadMasks,
        ...labelOwnership,
        ...containerBorderRuns.map((hit) => ({
          severity: qualityGatesEnforced ? 'error' : 'warning',
          code: 'composition/container-border-run',
          relationship: relationshipRecord(hit.relation),
          frame: frameRecord(hit.frame),
          side: hit.side,
          segmentIndex: hit.segmentIndex,
          ...roundedCorridor(hit.overlapStart, hit.overlapEnd, hit.overlapLength),
        })),
        ...labelRouteClearance.map((hit) => ({
          severity: labelClearanceIsError ? 'error' : 'warning',
          code: 'composition/label-route-clearance',
          label: hit.label?.label || hit.labelRelation?.label || '',
          labelRelationship: relationshipRecord(hit.labelRelation),
          otherRelationship: relationshipRecord(hit.otherRelation),
          segmentIndex: hit.segmentIndex,
          labelRect: roundedRect(hit.rect),
          clearance: Math.round(hit.clearance * 10) / 10,
          intersectionLength: Math.round((hit.intersectionLength || 0) * 10) / 10,
          threshold: hit.threshold,
          from: hit.start.map((value) => Math.round(value * 10) / 10),
          to: hit.end.map((value) => Math.round(value * 10) / 10),
        })),
        ...labelCanvasOverflow.map((hit) => {
          const label = hit.label?.label || hit.relation?.label || '';
          return {
            severity: labelContainmentIsError ? 'error' : 'warning',
            code: 'composition/label-canvas-containment',
            label,
            relationship: relationshipRecord(hit.relation),
            labelRect: roundedRect(hit.rect),
            viewBox: hit.viewBox,
            viewBoxOrigin: hit.viewBoxOrigin,
            overflowPx: hit.overflowPx,
            detail: `[composition/label-canvas-containment] ${qualityProfile} label "${label}" on ${relationshipName(hit.relation)} extends past the ${describeLabelCanvasOverflow(hit)} (label rect ${formatRect(hit.rect)}; viewBox ${hit.viewBox[0]}x${hit.viewBox[1]}${hit.viewBoxOrigin.some(Boolean) ? ` at ${hit.viewBoxOrigin[0]},${hit.viewBoxOrigin[1]}` : ''}) — use renderer-supported label controls (shorten the label or reorder participants for sequence; otherwise labelAt, labelDx, labelDy, or labelSegment), or enlarge meta.viewBox.`,
          };
        }),
        ...relationshipCrossings.map((hit) => ({
          severity: crossingIsError ? 'error' : 'warning',
          code: 'composition/proper-crossing',
          relationship: relationshipRecord(hit.left),
          otherRelationship: relationshipRecord(hit.right),
          point: hit.point.map((value) => Math.round(value * 10) / 10),
        })),
        ...(crossingAnalysis.exhausted ? [{
          severity: 'error',
          code: 'composition/crossing-analysis-budget',
          attemptedPairs: crossingAnalysis.attemptedPairs,
          attemptedSegmentPairs: crossingAnalysis.attemptedSegmentPairs,
          pairLimit: maxCrossingPairChecks,
          segmentPairLimit: maxCrossingSegmentPairChecks,
          exhaustedBudget: crossingAnalysis.exhaustedBudget,
          detail: crossingBudgetFailure,
          supportedFixes: crossingBudgetFixes(crossingAnalysis),
        }] : []),
        ...ambiguousCorridors.map((hit) => ({
          severity: corridorIsError ? 'error' : 'warning',
          code: 'composition/ambiguous-corridor',
          relationship: relationshipRecord(hit.left.relation),
          otherRelationship: relationshipRecord(hit.right.relation),
          segmentIndex: hit.leftSegment,
          otherSegmentIndex: hit.rightSegment,
          overlapLength: Math.round(hit.overlapLength * 10) / 10,
          from: hit.overlapStart.map((value) => Math.round(value * 10) / 10),
          to: hit.overlapEnd.map((value) => Math.round(value * 10) / 10),
        })),
        ...arrowheadCollisions.map((hit) => ({
          severity: corridorIsError ? 'error' : 'warning',
          code: 'composition/arrowhead-collision',
          relationship: relationshipRecord(hit.left.relation),
          otherRelationship: relationshipRecord(hit.right.relation),
          distancePx: hit.distance,
          minimumPx: hit.minimum,
          endpoints: [hit.left.tip, hit.right.tip],
        })),
        ...routeRhythmIssues.map((hit) => ({
          severity: rhythmIsError ? 'error' : 'warning',
          code: hit.code,
          relationship: relationshipRecord(hit.relation),
          segmentIndex: hit.segmentIndex,
          position: hit.position,
          length: Math.round(hit.length * 10) / 10,
          from: hit.start.map((value) => Math.round(value * 10) / 10),
          to: hit.end.map((value) => Math.round(value * 10) / 10),
        })),
        ...(desktopReadabilityIssue ? [{
          severity: desktopReadabilityIsError ? 'error' : 'warning',
          code: 'composition/desktop-readability',
          ...(desktopReadabilityIssue.nodeId ? { nodeId: desktopReadabilityIssue.nodeId } : {}),
          owner: desktopReadabilityIssue.owner,
          viewportWidth: DESKTOP_READABILITY_VIEWPORT.width,
          viewportHeight: DESKTOP_READABILITY_VIEWPORT.height,
          availableDiagramWidth: desktopReadability.evidence.availableDiagramWidth,
          budgetBasis: desktopReadability.evidence.budgetBasis,
          readerContract: desktopReadability.evidence.readerContract,
          requestedTargetPx: desktopReadability.evidence.requestedTargetPx,
          requestedTargetMet: desktopReadability.evidence.requestedTargetMet,
          budgetLimit: desktopReadability.evidence.limit,
          viewBoxWidth: desktopReadabilityIssue.viewBoxWidth,
          scale: desktopReadabilityIssue.scale,
          text: desktopReadabilityIssue.text,
          detail: desktopReadabilityIssue.detail,
          sourceFontPx: desktopReadabilityIssue.sourceFontPx,
          projectedFontPx: desktopReadabilityIssue.projectedFontPx,
          minimumProjectedFontPx: MIN_PROJECTED_NODE_TEXT_PX,
        }] : []),
        ...(viewportHeightIssue ? [{
          severity: viewportHeightIsError ? 'error' : 'warning',
          code: 'composition/viewport-height',
          readerFit: svgAttrs['data-reader-fit'] || null,
          viewBoxWidth: viewBoxSize(svgAttrs)[0],
          viewBoxHeight: viewBoxSize(svgAttrs)[1],
          ...viewportHeightIssue,
          detail: `[composition/viewport-height] ${describeFixedWidthOverflow({ ...viewportHeightIssue, viewBoxWidth: viewBoxSize(svgAttrs)[0], viewBoxHeight: viewBoxSize(svgAttrs)[1] })}`,
        }] : []),
      ],
    };
    addCheck(
      'label_route_clearance',
      !labelClearanceIsError || labelRouteClearance.length === 0,
      labelRouteClearance.map((hit) => (
        `[composition/label-route-clearance] ${qualityProfile} label "${hit.label?.label || hit.labelRelation?.label || ''}" on ${relationshipName(hit.labelRelation)} is ${Math.round(hit.clearance * 10) / 10}px from ${relationshipName(hit.otherRelation)} segment ${hit.segmentIndex} [${formatPoint(hit.start)}] -> [${formatPoint(hit.end)}]${hit.intersectionLength > 0 ? ` with ${Math.round(hit.intersectionLength * 10) / 10}px hidden by the mask` : ''} (minimum ${hit.threshold}px) — use renderer-supported label controls (message y for sequence; otherwise labelAt, labelDx, labelDy, or labelSegment), or adjust the other relationship route/via/channel.`
      )),
    );
    addCheck(
      'relationship_crossings',
      !crossingAnalysis.exhausted && (!crossingIsError || relationshipCrossings.length === 0),
      [...relationshipCrossings.map((hit) => (
        `[composition/proper-crossing] ${qualityProfile} ${relationshipName(hit.left)} crosses ${relationshipName(hit.right)} at [${formatPoint(hit.point)}]`
      )), ...(crossingBudgetFailure ? [`[composition/crossing-analysis-budget] ${crossingBudgetFailure}`] : [])],
    );
    addCheck(
      'relationship_corridors',
      !corridorIsError || ambiguousCorridors.length + arrowheadCollisions.length === 0,
      [...ambiguousCorridors.map((hit) => (
        `[composition/ambiguous-corridor] ${qualityProfile} ${relationshipName(hit.left.relation)} shares a ${Math.round(hit.overlapLength * 10) / 10}px corridor with ${relationshipName(hit.right.relation)} at [${formatPoint(hit.overlapStart)}] -> [${formatPoint(hit.overlapEnd)}]`
      )), ...arrowheadCollisions.map((hit) => (
        `[composition/arrowhead-collision] ${qualityProfile} ${relationshipName(hit.left.relation)} and ${relationshipName(hit.right.relation)} have incoming arrowheads ${hit.distance}px apart (minimum ${hit.minimum}px) — enlarge or reposition the destination, or choose separate toSide ports.`
      ))],
    );
    addCheck(
      'container_border_runs',
      !qualityGatesEnforced || containerBorderRuns.length === 0,
      containerBorderRuns.map((hit) => (
        `[composition/container-border-run] ${relationshipName(hit.relation)} follows ${frameName(hit.frame)} ${hit.side} border for ${Math.round(hit.overlapLength * 10) / 10}px on segment ${hit.segmentIndex} [${formatPoint(hit.overlapStart)}] -> [${formatPoint(hit.overlapEnd)}]`
      )),
    );
    addCheck(
      'route_rhythm',
      !rhythmIsError || routeRhythmIssues.length === 0,
      routeRhythmIssues.map((hit) => (
        `[${hit.code}] ${qualityProfile} ${relationshipName(hit.relation)} has a ${Math.round(hit.length * 10) / 10}px ${hit.position} segment ${hit.segmentIndex} [${formatPoint(hit.start)}] -> [${formatPoint(hit.end)}]`
      )),
    );

    if (legendFragment !== null) {
      const legendBoxes = collectLegendBoxes(legendFragment);
      const collisions = collectLegendCollisions(arrows, legendBoxes);
      addCheck(
        'legend_clearance',
        collisions.length === 0,
        collisions.map((hit) => `${hit.arrow.kind} ${hit.arrow.index} crosses legend ${hit.box.label}`),
      );
    } else {
      addCheck('legend_clearance', true, ['no legend marker found']);
    }
  }

  const svgPathDiagnostics = pathDiagnostics.filter(
    item => item.code === 'artifact/svg-path-malformed' || item.code === 'artifact/svg-path-unsupported',
  );
  if (svgPathDiagnostics.length) addCheck('svg_path_data', false, svgPathDiagnostics.map(item => item.message));

  const ok = checks.every((check) => check.ok) && composition.status !== 'fail';
  if (artifact == null) {
    const bytes = Buffer.from(html, 'utf8');
    artifact = { sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length };
  }
  return {
    ok, file, artifact,
    checks, composition, ...(layout ? { layout } : {}),
    ...(pathDiagnostics.length ? { diagnostics: pathDiagnostics } : {}),
  };
}

function collectArrows(fragment, { useActualPoints, dataflow, inspectedPath }) {
  const arrows = [];
  const drawn = [];
  let incomplete = false;
  const routeTag = /marker-end|data-(?:er-trunk|class-relationship|tree-ancestors)/i;
  if (!routeTag.test(fragment)) return { arrows, drawn, incomplete };
  let pathIndex = 0;
  let relationshipIndex = 0;
  let previousTag = null;
  let previousTagEnd = 0;

  for (const [tag, viewport] of svgTagsWithViewports(fragment)) {
    const name = tag[2]?.toLowerCase();
    if (tag[1] || !['path', 'line'].includes(name)) continue;
    if (name === 'path') pathIndex += 1;
    const tagStart = tag.index;
    const raw = tag[0];
    const gap = previousTag ? fragment.slice(previousTagEnd, tagStart) : '';
    const precedingUnderlay = previousTag
      && /^\s*$/.test(gap)
      && previousTag.name === 'path'
      && previousTag.underlayAttrs;
    const underlay = name === 'path' && raw.includes('automatic-crossover-underlay') && isSelfClosingTag(raw)
      ? parseHtmlSvgAttrs(raw) : null;
    previousTag = { name, underlayAttrs: underlay?.['data-graph-role'] === 'automatic-crossover-underlay' ? underlay : null };
    previousTagEnd = tagStart + raw.length;
    if (!routeTag.test(raw)) continue;
    const attrs = parseHtmlSvgAttrs(raw);
    const arrow = Object.hasOwn(attrs, 'marker-end');
    const trunk = !arrow && name === 'path' && Object.hasOwn(attrs, 'data-er-trunk');
    // Keep marker-based gates and their indices stable. The reader also
    // sees separate ER buses, UML diamonds/triangles at the start of a
    // path and Tree branches with no end marker at all.
    if (!arrow && !trunk && !(attrs['data-edge-from'] && attrs['data-edge-to']
      && (Object.hasOwn(attrs, 'data-class-relationship') || Object.hasOwn(attrs, 'data-tree-ancestors')))) continue;
    const variant = decodeNumericReferences((attrs.class || '').replaceAll('&Tab;', '\t').replaceAll('&NewLine;', '\n'))
      .split(/[ \t\r\n\f]+/)
      .find(token => RELATIONSHIP_CLASSES.has(token));
    if (!variant) continue;
    if (!trunk) relationshipIndex += 1;
    const strokeWidthPercentageBasis = Math.hypot(...viewport) / Math.SQRT2;
    const routeStrokeWidth = parseSvgLength(attrs['stroke-width'], strokeWidthPercentageBasis);
    const underlayStrokeWidth = parseSvgLength(precedingUnderlay?.['stroke-width'], strokeWidthPercentageBasis);
    const verifiedCrossoverHalo = attrs['data-composition-crossover'] === 'halo'
      && precedingUnderlay?.d === attrs.d
      && ['opacity', 'stroke-opacity'].every(key => Number(precedingUnderlay[key] ?? 1) === 1)
      && !['style', 'class', 'display', 'visibility', 'filter', 'mask', 'transform', 'clip-path', 'stroke-dasharray'].some(key => Object.hasOwn(precedingUnderlay, key))
      && precedingUnderlay?.fill === 'none'
      && precedingUnderlay?.stroke === 'var(--mask)'
      && precedingUnderlay?.['pointer-events'] === 'none'
      && Number.isFinite(routeStrokeWidth)
      && Number.isFinite(underlayStrokeWidth)
      && underlayStrokeWidth >= routeStrokeWidth + 3;
    let subpaths = null;
    if (name === 'path') {
      const analysis = arrow ? inspectedPath(attrs, tag.index, pathIndex, 'relationship')
        : analyzeSvgPath(decodeNumericReferences(attrs.d || ''));
      if (!arrow && !analysis.ok) {
        incomplete = true;
        continue;
      }
      subpaths = analysis.subpaths;
    }
    const segments = subpaths ? subpaths.flatMap(part => part.segments) : lineSegments(attrs);
    const borderSegments = subpaths ? subpaths.flatMap(part => part.straightSegments) : segments;
    const straightSubpaths = subpaths ? subpaths.flatMap(part => continuousRoutePoints(part.straightSegments))
      : continuousRoutePoints(segments);
    // Legacy single-path metadata remains supported. It cannot bridge actual moveto boundaries.
    const authoredPoints = arrow && !useActualPoints && (!subpaths || subpaths.length === 1)
      ? parseRoutePoints(attrs['data-composition-points']) : null;
    const routeSubpaths = authoredPoints ? [authoredPoints] : straightSubpaths;
    const route = {
      kind: name,
      index: relationshipIndex,
      ...(trunk ? { trunkPathIndex: pathIndex } : {}),
      raw,
      // Trust route intent only for a semantic edge with one visible direct
      // segment. A stale marker on bent/curved geometry cannot waive the gate.
      authoredStraight: attrs['data-composition-route'] === 'straight'
        && Boolean(attrs['data-edge-from'] && attrs['data-edge-to'])
        && segments.length === 1 && borderSegments.length === 1
        && (!subpaths || (subpaths.length === 1 && !subpaths[0].closed)),
      crossoverHalo: verifiedCrossoverHalo,
      independentPorts: verifiedCrossoverHalo && attrs['data-composition-independent'] === 'true',
      // Compatibility with first-round exports lacking a root layout contract.
      // Readable-v2's root contract supersedes this narrower automatic-pair rule.
      // This marker never certifies a crossover halo or waives a quality rule.
      automaticWorkflowRoute: attrs['data-composition-routing'] === 'workflow-v2-auto',
      junction: attrs['data-composition-junction'] || null,
      width: routeStrokeWidth,
      markerEnd: attrs['marker-end'],
      markerApproach: markerApproach(subpaths ? subpaths.at(-1)?.commands : segments),
      ...(attrs['data-er-ends'] ? { erMarkers: [attrs['marker-start'], attrs['marker-end']] } : {}),
      variant: variant.slice(2),
      role: attrs['data-edge-role'],
      segments,
      visiblePaths: subpaths ? subpaths.map(part => prepareCrossingPath(part.commands)) : [prepareCrossingPath(segments)],
      ...(dataflow ? { straightSubpaths, visibleRouteSubpaths: subpaths ? subpaths.flatMap(part => continuousRoutePoints(part.segments))
        : continuousRoutePoints(segments) } : {}),
      borderSegments,
      ...((useActualPoints || !arrow) && subpaths?.some(part => part.commands.some(command => command.control))
        ? { budgetPaths: subpaths.flatMap(workflowBudgetPaths) } : {}),
      routePoints: routeSubpaths.length === 1 ? routeSubpaths[0] : [],
      routeSubpaths,
      from: attrs['data-edge-from'] || attrs['data-composition-edge-from'],
      to: attrs['data-edge-to'] || attrs['data-composition-edge-to'],
      id: attrs['data-edge-id'] || attrs['data-composition-edge-id'],
      key: attrs['data-edge-key'],
      label: attrs['data-edge-label'],
      offset: tag.index,
    };
    if (arrow) arrows.push(relationshipIndex === arrows.length + 1 ? route : { ...route, index: arrows.length + 1 });
    drawn.push(route);
  }

  return { arrows, drawn, incomplete };
}

function collectLabelOwnership(labels, arrows) {
  const gap = (rect, route, limit) => route.visiblePaths.reduce((nearest, path) =>
    Math.min(nearest, drawnPathRectClearance(path, rect, nearest)), limit);
  return labels.flatMap(({ rect, label, relation }) => {
    const own = gap(rect, relation, Infinity);
    if (!Number.isFinite(own)) return [];
    let nearest = own;
    let competing = null;
    for (const other of arrows) {
      if (other === relation || (other.key !== undefined && other.key === relation.key)) continue;
      const distance = gap(rect, other, nearest);
      if (distance + 0.0001 < nearest) {
        nearest = distance;
        competing = other;
      }
    }
    return competing ? [{
      severity: 'info',
      code: 'composition/label-route-ownership',
      label,
      labelRelationship: relationshipRecord(relation),
      otherRelationship: relationshipRecord(competing),
      ownClearance: Math.round(own * 10) / 10,
      otherClearance: Math.round(nearest * 10) / 10,
      labelRect: roundedRect(rect),
      detail: `Label "${label}" is closer to ${relationshipName(competing)} than to its own route.`,
    }] : [];
  });
}

// Inspect the painted subpaths, not the route metadata. A stroke must
// enter the mask's interior; a tangent at a rounded corner is harmless.
function coveredFrameRoutes(labels, arrows) {
  return labels.flatMap(({ rect, label, frame, offset }) => {
    const inner = { x: rect.x + 2, y: rect.y + 2, width: rect.width - 4, height: rect.height - 4 };
    if (!(inner.width > 0 && inner.height > 0)) return [];
    return arrows.filter(arrow => arrow.offset < offset
      && arrow.visiblePaths.some(path => drawnPathRectClearance(path, inner, 0) === 0))
      .map(arrow => ({ frame, label, relationship: relationshipRecord(arrow), labelRect: roundedRect(rect) }));
  });
}

function collectLabelArrowheadMasks(labels, arrows, svg) {
  if (!labels.length) return [];
  const definitions = arrowheadMarkerDefinitions(svg);
  const markers = arrows.flatMap(arrow => {
    const id = arrow.markerEnd?.match(/^url\(#(arrowhead(?:-[\w-]+)?)\)$/)?.[1];
    const end = arrow.markerApproach;
    if (!id || !end) return [];
    const stroke = Number.isFinite(arrow.width) ? arrow.width : (arrow.variant === 'emphasis' ? 1.8 : 1.5);
    const marker = arrowheadTriangle(end.end, end.start, stroke, definitions.get(id));
    return marker ? [{ arrow, marker }] : [];
  });
  return labels.flatMap(({ rect, label, relation, frame, offset }) => markers.flatMap(({ arrow, marker }) => (
    (!frame || arrow.offset < offset) && rect.width > 0 && rect.height > 0 && maskCoversArrowhead(rect, marker) ? [{
      severity: 'info',
      code: frame ? 'composition/frame-title-arrowhead-mask' : 'composition/label-arrowhead-mask',
      label,
      ...(frame ? { frame } : { labelRelationship: relationshipRecord(relation) }),
      otherRelationship: relationshipRecord(arrow),
      labelRect: roundedRect(rect),
      detail: `${frame ? 'Frame title' : 'Label'} "${label}" covers an arrowhead of ${relationshipName(arrow)}.`,
    }] : []
  )));
}

// For review metrics only, recover an orthogonal turn from its two SVG
// tangents. Collision, rhythm and label checks still inspect the painted
// segments. Never bridge a moveto or an unrelated curve with a virtual line.
function workflowBudgetPaths({ commands, straightSegments }) {
  if (!commands.length) return continuousRoutePoints(straightSegments);
  const points = [commands[0].start];
  for (const { start, control, end } of commands) {
    if (control) {
      if ((start[0] === control[0] && control[1] === end[1])
        || (start[1] === control[1] && control[0] === end[0])) points.push(control);
      else return continuousRoutePoints(straightSegments);
    }
    points.push(end);
  }
  return [normalizeRoutePoints(points)];
}

function continuousRoutePoints(segments) {
  const parts = [];
  for (const { start, end } of segments) {
    const previous = parts.at(-1);
    // 非共线 Q 不参与直线预算；其两端也不能被拼接成一条虚构直线。
    if (previous && previous.at(-1)[0] === start[0] && previous.at(-1)[1] === start[1]) {
      previous.push(end);
    } else {
      parts.push([start, end]);
    }
  }
  // 保留没有直线的子路径位置，避免把前一片段误认作语义终点。
  return parts.length ? parts : [[]];
}

// Keep relationship identity separate from its disconnected drawing pieces.
// Normalizing each piece also makes evidence segment indices stable across consumers.
function routeParts(entry) {
  const subpaths = entry.relation.routeSubpaths || [entry.points];
  let segmentOffset = 0;
  return subpaths.flatMap((points, subpathIndex) => {
    const normalized = normalizeRoutePoints(points);
    const part = { ...entry, points: normalized, segmentOffset,
      sourceEndpoint: subpathIndex === 0, targetEndpoint: subpathIndex === subpaths.length - 1 };
    segmentOffset += Math.max(0, normalized.length - 1);
    return normalized.length > 1 ? [part] : [];
  });
}

function subpathBudgetMetrics(routed) {
  const visible = measureSubpaths(routed);
  if (!routed.some(entry => entry.relation.budgetPaths)) return visible;
  // A fillet shortens the painted segments. Keep their length and rhythm
  // metrics, using the tangent intersections only for turns and stretch.
  const { maxBends, routesOverSuggestedBends, maxStretch, routesOverSuggestedStretch } = measureSubpaths(routed.map(entry => {
    const paths = entry.relation.budgetPaths;
    return paths ? { ...entry, points: paths[0], relation: { ...entry.relation, routeSubpaths: paths } } : entry;
  }));
  return { ...visible, maxBends, routesOverSuggestedBends, maxStretch, routesOverSuggestedStretch };
}

function measureSubpaths(entries) {
  if (entries.every(entry => entry.relation.routeSubpaths.length <= 1)) {
    return routeBudgetMetrics({ routedRelations: entries });
  }
  const total = routeBudgetMetrics({ routedRelations: [] });
  for (const entry of entries) {
    const parts = routeParts(entry);
    const metrics = routeBudgetMetrics({ routedRelations: parts });
    metrics.maxBends = parts.reduce((sum, part) => sum + Math.max(0, part.points.length - 2), 0);
    // A relationship may exceed a budget in several pieces; count its identity once.
    metrics.routesOverSuggestedBends = Number(metrics.maxBends > 2);
    metrics.routesOverSuggestedStretch = Number(metrics.routesOverSuggestedStretch > 0);
    for (const [key, value] of Object.entries(metrics)) {
      if (key.startsWith('max')) total[key] = value == null ? total[key] : Math.max(total[key] ?? value, value);
      else if (key.startsWith('min')) total[key] = value == null ? total[key] : Math.min(total[key] ?? value, value);
      else total[key] += value;
    }
  }
  return total;
}

function subpathRhythmIssues(entries) {
  return entries.flatMap(entry => routeParts(entry).flatMap(part => (
    collectRouteRhythmIssues({ routedRelations: [part] }).map(issue => ({
      ...issue, segmentIndex: issue.segmentIndex + part.segmentOffset,
    }))
  )));
}

function subpathCorridors({ routedRelations, ...options }) {
  if (routedRelations.every(entry => entry.relation.routeSubpaths.length <= 1)) {
    return collectAmbiguousCorridors({ routedRelations, ...options });
  }
  const hits = [];
  const parts = routedRelations.map(routeParts);
  for (let left = 0; left < parts.length; left += 1) {
    for (let right = left + 1; right < parts.length; right += 1) {
      let longest;
      for (const a of parts[left]) for (const b of parts[right]) {
        const hit = collectAmbiguousCorridors({ routedRelations: [a, b], ...options })[0];
        if (hit && (!longest || hit.overlapLength > longest.overlapLength + 0.0001)) {
          longest = { ...hit, leftSegment: hit.leftSegment + a.segmentOffset,
            rightSegment: hit.rightSegment + b.segmentOffset };
        }
      }
      if (longest) hits.push(longest);
    }
  }
  return hits;
}

function subpathLabelClearance({ routedRelations, labels, threshold }) {
  if (routedRelations.every(entry => entry.relation.routeSubpaths.length <= 1)) {
    return collectLabelRouteClearance({ routedRelations, labels, threshold });
  }
  // The shared helper deduplicates by relationship identity. Measure each piece
  // independently, then preserve one nearest hit per label/relationship pair.
  const hits = [];
  const seen = new Set();
  for (const entry of routedRelations) {
    const relation = entry.relation;
    const identity = relation.key !== undefined ? `key:${relation.key}`
      : relation.id ? `id:${relation.from || ''}\0${relation.to || ''}\0${relation.id}` : `index:${entry.relationIndex}`;
    if (seen.has(identity) || !routeParts(entry).length) continue;
    seen.add(identity);
    const nearest = new Map();
    for (const part of routeParts(entry)) {
      for (const hit of collectLabelRouteClearance({ routedRelations: [part], labels, threshold })) {
        const current = nearest.get(hit.labelRelationIndex);
        if (!current || hit.clearance < current.clearance) nearest.set(hit.labelRelationIndex, {
          ...hit, segmentIndex: hit.segmentIndex + part.segmentOffset,
        });
      }
    }
    hits.push(...nearest.values());
  }
  return hits;
}

function collectRelationshipLabelMasks(fragment, arrows) {
  const labels = [];
  for (const match of fragment.matchAll(/<g\b[^>]*\bdata-edge-(?:key|id|from)="[^"]*"[^>]*>[\s\S]*?<\/g>/gi)) {
    const group = match[0];
    const groupAttrs = parseAttrs(group.match(/<g\b[^>]*>/i)?.[0] || '');
    const rectTag = [...group.matchAll(/<rect\b[^>]*>/gi)]
      .map((item) => item[0])
      .find((tag) => /\bclass="[^"]*\bc-mask\b/.test(tag));
    if (!rectTag) continue;
    const attrs = parseAttrs(rectTag);
    const rect = {
      x: numberAttr(attrs, 'x'),
      y: numberAttr(attrs, 'y'),
      width: numberAttr(attrs, 'width'),
      height: numberAttr(attrs, 'height'),
    };
    if (![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite)) continue;
    const groupStart = match.index;
    const groupEnd = groupStart + group.length;
    const containedOwner = arrows.find((arrow) => (
      arrow.offset > groupStart
      && arrow.offset < groupEnd
      && arrow.from === groupAttrs['data-edge-from']
      && arrow.to === groupAttrs['data-edge-to']
      && (!groupAttrs['data-edge-id'] || !arrow.id || arrow.id === groupAttrs['data-edge-id'])
    ));
    const owner = arrows.find((arrow) => (
      groupAttrs['data-edge-key'] !== undefined && arrow.key === groupAttrs['data-edge-key']
    )) || containedOwner || arrows.find((arrow) => (
      arrow.id === groupAttrs['data-edge-id']
      && arrow.from === groupAttrs['data-edge-from']
      && arrow.to === groupAttrs['data-edge-to']
    ));
    if (!owner) continue;
    if (owner.key === undefined && groupAttrs['data-edge-key'] !== undefined) owner.key = groupAttrs['data-edge-key'];
    if (!owner.id && groupAttrs['data-edge-id']) owner.id = groupAttrs['data-edge-id'];
    if (!owner.label && groupAttrs['data-edge-label']) owner.label = groupAttrs['data-edge-label'];
    labels.push({
      relation: owner,
      relationIndex: owner.index,
      label: groupAttrs['data-edge-label'] || '',
      rect,
    });
  }
  return labels;
}

function roundedRect(rect) {
  return Object.fromEntries(Object.entries(rect).map(([key, value]) => [key, Math.round(value * 10) / 10]));
}

function roundedCorridor(start, end, length) {
  const round = value => Math.round(value * 10) / 10;
  return { overlapLength: round(length), from: start.map(round), to: end.map(round) };
}

function roundedRouteMetrics(metrics) {
  return {
    ...metrics,
    maxStretch: metrics.maxStretch == null ? null : Math.round(metrics.maxStretch * 1000) / 1000,
    minSegmentPx: metrics.minSegmentPx == null ? null : Math.round(metrics.minSegmentPx * 10) / 10,
    minInteriorSegmentPx: metrics.minInteriorSegmentPx == null ? null : Math.round(metrics.minInteriorSegmentPx * 10) / 10,
  };
}

function parseRoutePoints(value) {
  if (!value) return null;
  const points = value.split(';').map((pair) => pair.split(',').map(Number));
  return points.length >= 2 && points.every(isPoint) ? points : null;
}

// A request and its reply may look like one arrow even with zero crossings.
// Use the drawn subpaths so stale metadata and gaps between strokes cannot
// create a shared run. The raw crossing pass already bounded the pair count.
function drawnFlowOverlaps(arrows, budget) {
  const paths = arrows.filter(arrow => arrow.from && arrow.to && arrow.visiblePaths.length)
    .map(arrow => ({ arrow, runs: arrow.straightSubpaths.flatMap(points => polylineSegments(normalizeRoutePoints(points))) }));
  const counterflows = [], shared = [];
  for (const [index, left] of paths.entries()) {
    for (let i = index + 1; i < paths.length; i++) {
      const right = paths[i];
      budget -= left.runs.length * right.runs.length;
      if (budget < 0) return null;
      let opposite, same;
      for (const { start: a, end: b } of left.runs) {
        for (const { start: c, end: d } of right.runs) {
          const overlap = opposingAxisOverlap(a, b, c, d);
          if (overlap) {
            if (overlap.length >= 8 - 0.0001 && (!opposite || overlap.length > opposite.length)) opposite = overlap;
          } else if (!opposite) {
            // Reversing one segment tests for travel in the same direction.
            const aligned = opposingAxisOverlap(a, b, d, c);
            if (aligned && aligned.length >= 8 - 0.0001 && (!same || aligned.length > same.length)) same = aligned;
          }
        }
      }
      // Count each pair once. An opposing run is the more ambiguous case.
      const longest = opposite ?? same;
      if (longest) (opposite ? counterflows : shared).push({
        left: relationshipRecord(left.arrow), right: relationshipRecord(right.arrow),
        ...roundedCorridor(longest.start, longest.end, longest.length),
      });
    }
  }
  return { counterflows, shared };
}

// The gate below counts at most one conflict per eligible pair. For
// readers, count every distinct crossing of the actual strokes, even
// between siblings or under a halo. A shared terminal or a tangent does
// not cross. Give this advisory pass its own bounded work allowance so
// it cannot change a gate result or report a partial count as zero.
const CROSSING_EPSILON = 1e-9;

// Use the same geometry as the narrow phase. Visible quadratic bounds
// include control points; legacy straight routes use their actual segments.
function crossingBounds(route, visible) {
  const bounds = [Infinity, Infinity, -Infinity, -Infinity];
  function include(x, y) {
    bounds[0] = Math.min(bounds[0], x - CROSSING_EPSILON);
    bounds[1] = Math.min(bounds[1], y - CROSSING_EPSILON);
    bounds[2] = Math.max(bounds[2], x + CROSSING_EPSILON);
    bounds[3] = Math.max(bounds[3], y + CROSSING_EPSILON);
  }
  if (visible) {
    for (const { bounds: [l, t, r, b] } of route.visiblePaths) {
      include(l, t);
      include(r, b);
    }
  } else {
    for (const { start, end } of route.segments) {
      include(...start);
      include(...end);
    }
  }
  return bounds;
}

function disjoint(a, b) {
  return a[2] < b[0] || b[2] < a[0] || a[3] < b[1] || b[3] < a[1];
}

function measureDrawnCrossings(arrows, pairLimit, segmentPairLimit, prune) {
  const paths = arrows.filter(arrow => (arrow.trunkPathIndex || (arrow.from && arrow.to)) && arrow.visiblePaths.length);
  const bounds = prune && paths.map(route => crossingBounds(route, true));
  const pairs = [];
  let count = 0;
  const consume = () => --segmentPairLimit >= 0;
  for (let i = 0; i < paths.length; i++) {
    const left = paths[i];
    for (let j = i + 1; j < paths.length; j++) {
      if (bounds && disjoint(bounds[i], bounds[j])) continue;
      if (--pairLimit < 0) return null;
      const right = paths[j];
      const points = [];
      for (const a of left.visiblePaths) {
        for (const b of right.visiblePaths) {
          const before = segmentPairLimit;
          const intersections = visibleCrossings(a, b, 129, consume);
          // Disjoint subpaths still consume work, including empty movetos.
          if (before === segmentPairLimit) consume();
          if (segmentPairLimit < 0) return null;
          for (const { point } of intersections) {
            if (points.some(([x, y]) => Math.abs(point[0] - x) <= 1e-9 && Math.abs(point[1] - y) <= 1e-9)) continue;
            points.push(point);
            if (points.length > 128) return null;
          }
        }
      }
      if (points.length) {
        pairs.push({ left, right, point: points[0], count: points.length });
        count += points.length;
      }
    }
  }
  return { pairs, count };
}

function collectRelationshipCrossings(
  arrows,
  includeSharedEndpoints = false,
  pairLimit = DEFAULT_MAX_CROSSING_PAIR_CHECKS,
  segmentPairLimit = DEFAULT_MAX_CROSSING_SEGMENT_PAIR_CHECKS,
  architecture = false,
  prune = true,
) {
  const relationships = arrows.filter((arrow) => arrow.from && arrow.to).map(arrow => {
    // A straight-through Dataflow via is part of the visible line's interior.
    if (arrow.visibleRouteSubpaths) {
      const segments = arrow.visibleRouteSubpaths.flatMap(points => polylineSegments(normalizeRoutePoints(points)));
      return { ...arrow, segments };
    }
    // Readable-v2 routePoints come from the visible path, never its metadata.
    // A straight-through via is not a visual endpoint; preserve real bends.
    return includeSharedEndpoints
      ? { ...arrow, segments: arrow.routeSubpaths.flatMap(forwardCollinearAnalysisSegments) }
      : arrow;
  }).filter((arrow) => arrow.segments.length);
  const crossings = [];
  const bounds = prune && relationships.map(route => crossingBounds(route, architecture));
  let attemptedPairs = 0;
  let attemptedSegmentPairs = 0;
  for (let leftIndex = 0; leftIndex < relationships.length; leftIndex += 1) {
    const left = relationships[leftIndex];
    for (let rightIndex = leftIndex + 1; rightIndex < relationships.length; rightIndex += 1) {
      const right = relationships[rightIndex];
      // Architecture counts interior crossings even when arrows share a
      // card. Other legacy layouts can opt in through their own contracts.
      if ([left.from, left.to].some((id) => id === right.from || id === right.to)
          && !includeSharedEndpoints
          && !architecture
          && !(left.independentPorts && right.independentPorts)
          && !(left.automaticWorkflowRoute && right.automaticWorkflowRoute)) continue;
      if (bounds && disjoint(bounds[leftIndex], bounds[rightIndex])) continue;
      if (attemptedPairs >= pairLimit) {
        return { crossings, attemptedPairs, attemptedSegmentPairs, exhausted: true, exhaustedBudget: 'relationship-pairs' };
      }
      attemptedPairs += 1;
      let point = null;
      if (architecture) {
        let exhausted = false;
        const consume = () => {
          if (attemptedSegmentPairs >= segmentPairLimit) {
            exhausted = true;
            return false;
          }
          attemptedSegmentPairs += 1;
          return true;
        };
        for (const a of left.visiblePaths) {
          for (const b of right.visiblePaths) {
            point = visibleCrossings(a, b, 1, consume)[0]?.point;
            if (point || exhausted) break;
          }
          if (point || exhausted) break;
        }
        if (exhausted) return { crossings, attemptedPairs, attemptedSegmentPairs, exhausted: true, exhaustedBudget: 'segment-pairs' };
        if (point) crossings.push({ left, right, point });
        continue;
      }
      for (const leftSegment of left.segments) {
        for (const rightSegment of right.segments) {
          if (attemptedSegmentPairs >= segmentPairLimit) {
            return { crossings, attemptedPairs, attemptedSegmentPairs, exhausted: true, exhaustedBudget: 'segment-pairs' };
          }
          attemptedSegmentPairs += 1;
          point = properSegmentIntersection(leftSegment.start, leftSegment.end, rightSegment.start, rightSegment.end);
          if (point) break;
        }
        if (point) break;
      }
      if (point) crossings.push({ left, right, point });
    }
  }
  return { crossings, attemptedPairs, attemptedSegmentPairs, exhausted: false, exhaustedBudget: null };
}

function crossingBudgetDetail(analysis, pairLimit, segmentPairLimit) {
  const attempted = analysis.exhaustedBudget === 'segment-pairs'
    ? `${analysis.attemptedSegmentPairs} segment pairs (limit ${segmentPairLimit}) after ${analysis.attemptedPairs} relationship pairs`
    : `${analysis.attemptedPairs} relationship pairs (limit ${pairLimit}) after ${analysis.attemptedSegmentPairs} segment pairs`;
  return `Crossing analysis stopped after ${attempted}; inspection is incomplete.`;
}

function crossingBudgetFixes(analysis) {
  return analysis.exhaustedBudget === 'segment-pairs'
    ? ['increase ARCHIFY_CHECK_MAX_CROSSING_SEGMENT_PAIR_CHECKS for this known-large artifact and rerun the check']
    : ['increase ARCHIFY_CHECK_MAX_CROSSING_PAIR_CHECKS for this known-large artifact and rerun the check'];
}

function positiveIntegerEnvironment(name, fallback) {
  const value = process.env[name];
  if (value === undefined || value === '') return fallback;
  return /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : fallback;
}

function relationshipName(arrow) {
  return arrow.id
    ? `relationship id "${arrow.id}" ("${arrow.from}" -> "${arrow.to}")`
    : `relationship "${arrow.from}" -> "${arrow.to}"`;
}

// Review evidence only. Mask rectangles are the visible node bounds emitted by
// our renderers. Skip transformed ancestry rather than mixing coordinate spaces.
function collectNodeGeometry(fragment) {
  const groups = [];
  const nodes = new Map();
  let transformedGroup = false;
  for (const token of fragment.matchAll(SVG_TAG_TOKEN)) {
    if (!token[2]) continue;
    const name = token[2].toLowerCase();
    if (name === 'g') {
      if (token[1]) groups.pop();
      else {
        const attrs = parseAttrs(token[0]);
        // The icon may sit inside a title anchor. Only the icon moves
        // in that local coordinate space, leaving the card mask in place.
        const parent = groups.at(-1);
        const anchoredIcon = parent?.['data-semantic-sigil'] && Object.hasOwn(parent, 'data-detail-anchor');
        if (attrs.transform && !attrs['data-semantic-sigil'] && !anchoredIcon) transformedGroup = true;
        if (!/\/\s*>$/.test(token[0])) groups.push(attrs);
      }
      continue;
    }
    if (name !== 'rect' || token[1] || groups.some((group) => group.transform)) continue;
    const attrs = parseAttrs(token[0]);
    const owner = [...groups].reverse().find((group) => group['data-node-id']);
    if (!owner || attrs.transform || !String(attrs.class || '').split(/\s+/).includes('c-mask')) continue;
    const box = ['x', 'y', 'width', 'height'].map((key) => numberAttr(attrs, key));
    if (!box.every(Number.isFinite) || box[2] <= 0 || box[3] <= 0) continue;
    const id = owner['data-node-id'];
    // Ambiguous ownership is not reliable evidence for moving a node.
    nodes.set(id, nodes.has(id) ? null : { id, label: owner['data-node-label'] || id, box });
  }
  return { nodeRects: [...nodes.values()].filter(Boolean), transformedGroup };
}

function directCorridorBlockers(relation, nodes) {
  const from = nodes.find((node) => node.id === relation.from);
  const to = nodes.find((node) => node.id === relation.to);
  if (!from || !to || from === to) return [];
  const center = ({ box: [x, y, w, h] }) => [x + w / 2, y + h / 2];
  const a = center(from);
  const b = center(to);
  const horizontal = Math.abs(a[1] - b[1]) < 0.01;
  const vertical = Math.abs(a[0] - b[0]) < 0.01;
  if (horizontal === vertical) return [];
  const axis = horizontal ? 0 : 1;
  const cross = 1 - axis;
  const [first, last] = a[axis] < b[axis] ? [from, to] : [to, from];
  const low = first.box[axis] + first.box[axis + 2];
  const high = last.box[axis];
  if (high <= low) return [];
  return nodes.filter((node) => node !== from && node !== to
    && node.box[axis] < high && node.box[axis] + node.box[axis + 2] > low
    && node.box[cross] < a[cross] && node.box[cross] + node.box[cross + 2] > a[cross]);
}

// Automatic ports need a 16px corner gutter and 14px between neighbours, so a
// side facing more counterparts than that fits pushes routes onto other sides.
function crowdedNodeSides(arrows, nodes) {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const demand = new Map();
  for (const arrow of arrows) {
    const from = byId.get(arrow.from);
    const to = byId.get(arrow.to);
    if (!from || !to || from === to) continue;
    for (const [node, other] of [[from, to], [to, from]]) {
      const [x, y, w, h] = node.box;
      const dx = other.box[0] + other.box[2] / 2 - (x + w / 2);
      const dy = other.box[1] + other.box[3] / 2 - (y + h / 2);
      const side = dx !== 0 && Math.abs(dx) >= Math.abs(dy) ? (dx < 0 ? 'left' : 'right') : (dy > 0 ? 'bottom' : 'top');
      const key = `${node.id}\u0000${side}`;
      const entry = demand.get(key) || { node, side, relationships: 0 };
      entry.relationships += 1;
      demand.set(key, entry);
    }
  }
  return [...demand.values()].flatMap(({ node, side, relationships }) => {
    const sidePx = side === 'left' || side === 'right' ? node.box[3] : node.box[2];
    const neededPx = 32 + 14 * (relationships - 1);
    return relationships > 1 && sidePx < neededPx
      ? [{ node: node.id, label: node.label, side, relationships, sidePx, neededPx }] : [];
  });
}

// A shared ERD trunk has no marker of its own. Its relationship paths still
// terminate at separate table ports. Measure the drawn ends, including split
// paths, instead of inferring ports from the placement or logical route points.
function coincidentCardinalityPorts(arrows) {
  const ports = new Map();
  for (const arrow of arrows) {
    if (!arrow.erMarkers || !arrow.from || !arrow.to || !arrow.segments.length) continue;
    const first = arrow.segments[0];
    const last = arrow.segments.at(-1);
    const ends = [
      [arrow.from, 'fromSide', first.start, first.end, arrow.erMarkers[0], 'start'],
      [arrow.to, 'toSide', last.end, last.start, arrow.erMarkers[1], 'end'],
    ];
    for (const [entityId, field, point, neighbor, marker, end] of ends) {
      const glyph = marker?.match(/^url\(#er-((?:one|many)(?:-optional)?)-(start|end)\)$/);
      if (!glyph || glyph[2] !== end) continue;
      const dx = neighbor[0] - point[0];
      const dy = neighbor[1] - point[1];
      if ((!dx && !dy) || (dx && dy)) continue;
      const side = dx ? (dx < 0 ? 'left' : 'right') : (dy < 0 ? 'top' : 'bottom');
      const key = JSON.stringify([entityId, side, point]);
      const port = ports.get(key) || { entityId, side, point, ends: [] };
      port.ends.push({ relationship: relationshipRecord(arrow), sideField: field, glyph: glyph[1] });
      ports.set(key, port);
    }
  }
  return [...ports.values()].filter((port) => port.ends.length > 1);
}

// ERD renders each shared stretch once and splits its branches at the
// junctions. Name only the branches spanning the reported crossing. A
// short bridge can connect two runs without belonging to either one.
function crossingRecords(drawn, budget) {
  const branches = drawn.filter(route => route.erMarkers && route.from && route.to && route.visiblePaths.length > 1);
  return (route, point) => {
    if (!route.trunkPathIndex) return relationshipRecord(route);
    const record = { kind: 'erd-trunk', artifactPathIndex: route.trunkPathIndex };
    if (!point || route.segments.length !== 1) return record;
    const { start, end } = route.segments[0];
    const axis = start[0] === end[0] ? 0 : 1;
    if (start[axis] !== end[axis]) return record;
    const along = 1 - axis;
    const members = [];
    for (const branch of branches) {
      if (--budget < 0) return record;
      if (branch.variant !== route.variant) continue;
      for (let i = 1; i < branch.visiblePaths.length; i++) {
        if (--budget < 0) return record;
        const a = branch.visiblePaths[i - 1].segments.at(-1)?.end;
        const b = branch.visiblePaths[i].segments[0]?.start;
        if (!a || !b || Math.abs(a[axis] - start[axis]) > 0.5 || Math.abs(b[axis] - start[axis]) > 0.5) continue;
        const low = Math.min(a[along], b[along]), high = Math.max(a[along], b[along]);
        if (low < Math.min(start[along], end[along]) || high > Math.max(start[along], end[along])
          || high - low < 1 || point[along] < low || point[along] > high) continue;
        if (members.length === 8) return { ...record, members, truncated: true };
        members.push(relationshipRecord(branch));
        break;
      }
    }
    return members.length ? { ...record, members } : record;
  };
}

function relationshipRecord(arrow) {
  const stableIndex = Number(arrow.key);
  return {
    id: arrow.id,
    from: arrow.from,
    to: arrow.to,
    label: arrow.label || '',
    collectionIndex: Number.isInteger(stableIndex) && stableIndex >= 0 ? stableIndex : arrow.index - 1,
    artifactIndex: arrow.index,
  };
}

function collectCompositionFrames(fragment, inspectedPath) {
  const frames = [];
  const frameLabels = [];
  let title;
  const kindAttribute = 'data-composition-frame-kind';
  const kindMarker = /data-composition-frame-kind/i;
  if (!kindMarker.test(fragment) && !fragment.includes('structural-frame-label-mask')) return { frames, frameLabels };
  let pathIndex = 0;
  for (const match of fragment.matchAll(SVG_TAG_TOKEN)) {
    const name = match[2]?.toLowerCase();
    if (!name) continue;
    // Frame title masks are painted above routes. Associate the first
    // element of the title group with its frame, never a nearby edge.
    const group = title;
    title = undefined;
    if (match[1]) continue;
    if (name === 'g' && match[0].includes('structural-frame-label')) {
      const attrs = parseHtmlSvgAttrs(match[0]);
      if (attrs['data-graph-role'] === 'structural-frame-label' && !isSelfClosingTag(match[0])) title = attrs;
    }
    if (group && name === 'rect') {
      const attrs = parseHtmlSvgAttrs(match[0]);
      if (attrs['data-graph-role'] === 'structural-frame-label-mask') {
        frameLabels.push({
          offset: match.index,
          frame: { kind: group[kindAttribute], id: group['data-composition-frame-id'] },
          label: group['data-composition-frame-label'] || '',
          rect: {
            x: numberAttr(attrs, 'x'), y: numberAttr(attrs, 'y'),
            width: numberAttr(attrs, 'width'), height: numberAttr(attrs, 'height'),
          },
        });
      }
    }
    if (!['rect', 'path', 'line'].includes(name)) continue;
    if (name === 'path') pathIndex += 1;
    if (!kindMarker.test(match[0])) continue;
    const attrs = parseHtmlSvgAttrs(match[0]);
    const kind = attrs[kindAttribute];
    if (!kind) continue;
    const identity = attrs['data-composition-frame-id'] || frames.length;
    if (name === 'rect') {
      const frame = {
        kind,
        id: identity,
        x: numberAttr(attrs, 'x'),
        y: numberAttr(attrs, 'y'),
        width: numberAttr(attrs, 'width'),
        height: numberAttr(attrs, 'height'),
        radius: numberAttr(attrs, 'rx') || 0,
      };
      if ([frame.x, frame.y, frame.width, frame.height].every(Number.isFinite)) frames.push(frame);
      continue;
    }
    const segments = name === 'line'
      ? lineSegments(attrs)
      : inspectedPath(attrs, match.index, pathIndex, 'structural-frame').subpaths.flatMap(part => part.segments);
    for (const [segmentIndex, segment] of segments.entries()) {
      frames.push({
        kind,
        id: segments.length > 1 ? `${identity}:${segmentIndex}` : identity,
        shape: 'line',
        start: segment.start,
        end: segment.end,
      });
    }
  }
  return { frames, frameLabels };
}

// Evidence for author review only. Automatic Architecture is identifiable by
// its intrinsic Reader contract; authored canvases must retain their geometry.
function collectArchitectureLeadingSpace({ svgAttrs, fragment, nodeRects, transformedGroup, frames, arrows, labels, frameLabels }) {
  const evidence = { measured: false, reviewSuggested: false };
  if (svgAttrs['data-reader-fit'] !== 'intrinsic-height'
      || svgAttrs['data-reader-primary-text'] !== '14'
      || transformedGroup
      || /<(?:path|line|rect|text)\b[^>]*\btransform\s*=/i.test(fragment)) return evidence;
  const [originX, originY, width, height] = viewBoxRect(svgAttrs);
  if (![originX, originY, width, height].every(Number.isFinite) || width <= 0 || height <= 0) return evidence;
  const nodeCount = [...fragment.matchAll(/<g\b[^>]*\bdata-node-id=/gi)].length;
  if (!nodeRects.length || nodeRects.length !== nodeCount) return evidence;
  const semanticArrows = arrows.filter((arrow) => arrow.from && arrow.to);
  if (semanticArrows.some((arrow) => !arrow.routeSubpaths.some(points => points.length))) return evidence;

  const occupied = nodeRects.map((node) => node.box[1]);
  for (const frame of frames) {
    const top = frame.shape === 'line'
      ? Math.min(frame.start[1], frame.end[1]) : frame.y;
    if (!Number.isFinite(top)) return evidence;
    occupied.push(top);
  }
  // Boundary titles can protrude above their structural frame.
  for (const { rect } of frameLabels) occupied.push(rect.y);
  for (const arrow of semanticArrows) {
    for (const points of arrow.routeSubpaths) for (const point of points) occupied.push(point[1]);
  }
  for (const label of labels) occupied.push(label.rect.y);
  if (!occupied.every(Number.isFinite)) return evidence;
  const occupiedTop = Math.min(...occupied);
  const gap = Math.max(0, occupiedTop - originY);
  const heights = nodeRects.map((node) => node.box[3]).sort((a, b) => a - b);
  const typicalNodeHeight = heights[Math.floor(heights.length / 2)];
  const ratio = gap / height;
  return {
    measured: true,
    emptyTopPx: Math.round(gap * 10) / 10,
    emptyTopRatio: Math.round(ratio * 1000) / 1000,
    occupiedTop: Math.round(occupiedTop * 10) / 10,
    viewBoxTop: originY,
    canvasHeight: height,
    typicalNodeHeight,
    reviewSuggested: gap > 2 * typicalNodeHeight && ratio > 0.2,
  };
}

function drilldownMarkFits(transform, box) {
  const translate = String(transform ?? '').match(/^\s*translate\(\s*([+-]?(?:\d+\.?\d*|\.\d+))(?:[\s,]+([+-]?(?:\d+\.?\d*|\.\d+)))?\s*\)\s*$/);
  if (!translate || !box) return false;
  const mx = Number(translate[1]);
  const my = Number(translate[2] ?? 0);
  const [x, y, width, height] = box;
  const tolerance = 0.01;
  return Number.isFinite(mx) && Number.isFinite(my)
    && mx - 6 >= x - tolerance && mx + 6 <= x + width + tolerance
    && my - 6 >= y - tolerance && my + 6 <= y + height + tolerance;
}

// Advisory only: fixed columns are a compatibility contract. Measure semantic
// content, including long labels/notes, rather than treating every wide canvas
// as wasted space. Auto-sized segment frames do not add a participant column.
function collectSequenceColumnSpace({ svgAttrs, fragment, nodeRects, arrows }) {
  const columnFit = svgAttrs['data-sequence-column-fit'];
  if (!['fixed', 'spread'].includes(columnFit)) return null;
  const evidence = { measured: false, reviewSuggested: false, columnFit };
  if (svgAttrs.transform) return evidence;
  // Brand badges stay inside their participant box. Drilldown marks use a
  // translated 6px-radius icon, whose footprint must also stay inside that box.
  const participantBoxes = new Map(nodeRects.map(({ id, box }) => [id, box]));
  const groups = [];
  for (const token of fragment.matchAll(SVG_TAG_TOKEN)) {
    if (!token[2]) continue;
    const name = token[2].toLowerCase();
    if (token[1]) {
      if (name === 'g') groups.pop();
      continue;
    }
    const attrs = parseAttrs(token[0]);
    const enclosing = groups.at(-1);
    const group = name === 'g';
    const participant = group && attrs['data-node-id'] ? participantBoxes.get(attrs['data-node-id']) : enclosing?.participant;
    const classes = String(attrs.class || '').split(/\s+/);
    const inBrand = enclosing?.inBrand || (group
      && Boolean(attrs['data-brand-mark'])
      && classes.includes('brand-mark'));
    if (group && classes.includes('archify-drilldown-mark')) {
      if (!drilldownMarkFits(attrs.transform, enclosing?.participant)) return evidence;
    } else if (!inBrand && attrs.transform && !(group && attrs['data-semantic-sigil'])) {
      return evidence;
    }
    if (group && !/\/\s*>$/.test(token[0])) groups.push({ inBrand, participant });
  }
  const [originX, , width, height] = viewBoxRect(svgAttrs);
  if (![originX, width, height].every(Number.isFinite) || width <= 0 || height <= 0) return evidence;
  const nodeCount = [...fragment.matchAll(/<g\b[^>]*\bdata-node-id=/gi)].length;
  if (!nodeRects.length || nodeCount !== nodeRects.length) return evidence;
  const semanticArrows = arrows.filter((arrow) => arrow.from && arrow.to);
  if (semanticArrows.some((arrow) => !arrow.routeSubpaths.some(points => points.length))) return evidence;
  const rightEdges = nodeRects.map((node) => node.box[0] + node.box[2]);
  for (const arrow of semanticArrows) {
    for (const points of arrow.routeSubpaths) for (const point of points) rightEdges.push(point[0]);
  }
  // Label plates, activations and segment titles also reserve horizontal room.
  for (const match of fragment.matchAll(/<rect\b[^>]*>/gi)) {
    const attrs = parseAttrs(match[0]);
    if (!String(attrs.class || '').split(/\s+/).includes('c-mask')) continue;
    rightEdges.push(numberAttr(attrs, 'x') + numberAttr(attrs, 'width'));
  }
  for (const match of fragment.matchAll(/<text\b([^>]*)>([\s\S]*?)<\/text>/gi)) {
    const attrs = parseAttrs(match[1]);
    // A wrapped note places each line in a <tspan> with its own x. Any other
    // line offset is not measured here.
    const lines = /<tspan\b/i.test(match[2])
      ? [...match[2].matchAll(/<tspan\b([^>]*)>([\s\S]*?)<\/tspan>/gi)]
        .map((line) => ({ attrs: { ...attrs, ...parseAttrs(line[1]) }, text: stripTags(line[2]).trim() }))
      : [{ attrs, text: stripTags(match[2]).trim() }];
    if (!lines.length || lines.some((line) => line.attrs.dx !== undefined)) return evidence;
    for (const line of lines) {
      const box = textBox(line.attrs, line.text);
      if (!box) return evidence;
      rightEdges.push(box.x2);
    }
  }
  if (!rightEdges.every(Number.isFinite)) return evidence;
  const occupiedRight = Math.max(...rightEdges);
  const gap = Math.max(0, originX + width - occupiedRight);
  const ratio = gap / width;
  const widths = nodeRects.map((node) => node.box[2]).sort((a, b) => a - b);
  const typicalParticipantWidth = widths[Math.floor(widths.length / 2)];
  return {
    measured: true,
    columnFit,
    participantCount: nodeCount,
    occupiedRight: Math.round(occupiedRight * 10) / 10,
    viewBoxLeft: originX,
    canvasWidth: width,
    emptyRightPx: Math.round(gap * 10) / 10,
    emptyRightRatio: Math.round(ratio * 1000) / 1000,
    typicalParticipantWidth,
    // Avoid stretching a small conversation merely to fill its canvas. These
    // conservative review thresholds never contribute errors or warnings.
    reviewSuggested: columnFit === 'fixed' && nodeCount >= 4
      && gap > 2 * typicalParticipantWidth && ratio > 0.25,
  };
}

// Sequence notes are direct text children of a semantic message group; message
// labels use a nested group. Inspect the emitted lines without changing layout.
// This is advisory: phase ownership still belongs to the author.
function collectSequenceNoteBorders({ svgAttrs, fragment, legendFragment, frames, arrows }) {
  if (!svgAttrs['data-sequence-column-fit'] || svgAttrs.transform) return [];
  const segments = frames.filter(frame => frame.kind === 'segment' && !frame.shape);
  if (!segments.length) return [];
  const automaticCanvas = svgAttrs['data-reader-fit'] === 'width-first';
  const visibleLegend = (legendFragment ?? fragment).includes(' data-legend=""');
  const legendGroup = legendFragment?.match(/<g\b[^>]*\sdata-legend=""[^>]*>([\s\S]*?)<\/g>/i);
  const legendTitle = legendGroup?.[1].match(/<text\b[^>]*>/i);
  const legendTitleY = legendTitle ? numberAttr(parseAttrs(legendTitle[0]), 'y') : NaN;
  const issues = [], stack = [];
  for (const tag of fragment.matchAll(SVG_TAG_TOKEN)) {
    const name = tag[2]?.toLowerCase();
    if (name === 'g') {
      if (tag[1]) stack.pop();
      else if (!tag[0].endsWith('/>')) stack.push(parseAttrs(tag[0]));
      continue;
    }
    if (name === 'rect' && !tag[1]) {
      const attrs = parseAttrs(tag[0]);
      if (attrs['data-composition-frame-kind'] === 'segment' && (attrs.transform || stack.some(group => group.transform))) return [];
    }
    if (name !== 'text' || tag[1] || stack.some(attrs => attrs.transform)) continue;
    const owner = stack.at(-1), attrs = parseAttrs(tag[0]);
    if (!owner?.['data-edge-key'] || !['context', 'fine'].includes(attrs['data-detail']) || attrs.transform || attrs.rotate || attrs.dx || attrs.dy) continue;
    const index = Number(owner['data-edge-key']);
    if (!Number.isSafeInteger(index) || index < 0) continue;
    const arrow = arrows[index], arrowY = arrow?.routePoints?.[0]?.[1];
    if (!Number.isFinite(arrowY)) continue;
    const end = fragment.indexOf('</text>', tag.index + tag[0].length);
    if (end < 0) continue;
    const content = fragment.slice(tag.index + tag[0].length, end);
    let baseline = numberAttr(attrs, 'y');
    const boxes = [];
    const spans = [...content.matchAll(/<tspan\b([^>]*)>([\s\S]*?)<\/tspan>/gi)];
    let supported = true;
    for (const span of spans.length ? spans : [[null, '', content]]) {
      const line = parseAttrs(span[1]);
      if (line.y !== undefined || line.dx !== undefined || line.rotate !== undefined || line.transform !== undefined) { supported = false; break; }
      baseline += Number(line.dy || 0);
      const box = textBox({ ...attrs, ...line, y: String(baseline) }, stripTags(span[2]));
      if (!box || ![box.x1, box.x2, box.y1, box.y2].every(Number.isFinite)) { supported = false; break; }
      boxes.push(box);
    }
    if (!supported || !boxes.length) continue;
    const note = { x: Math.min(...boxes.map(b => b.x1)), y: Math.min(...boxes.map(b => b.y1)) };
    note.width = Math.max(...boxes.map(b => b.x2)) - note.x;
    note.height = Math.max(...boxes.map(b => b.y2)) - note.y;
    const bottom = note.y + note.height;
    for (const frame of segments) {
      const border = frame.y + frame.height;
      if (!(arrowY >= frame.y && arrowY < border && note.y < border && bottom > border + 0.5)) continue;
      const requiredTo = Math.ceil(bottom + 4);
      // Keep 12px between the frame and the legend band, which starts
      // 10px above its title baseline.
      const legendFits = automaticCanvas || !visibleLegend
        || (Number.isFinite(legendTitleY) && requiredTo + 22 <= legendTitleY);
      const safe = legendFits && /^\d+$/.test(String(frame.id))
        && requiredTo <= viewBoxRect(svgAttrs)[1] + viewBoxRect(svgAttrs)[3] - 45
        && !arrows.some(other => other.routePoints.some(point => point[1] > border - 4 && point[1] < requiredTo + 4))
        && !segments.some(other => other !== frame && other.y < requiredTo && other.y + other.height > border);
      const segmentPath = `/segments/${frame.id}/to`;
      issues.push({
        code: 'sequence/note-segment-border', reviewSuggested: true,
        message: `Note on message "${owner['data-edge-label'] || owner['data-edge-id'] || index}" ends at y=${Math.ceil(bottom)}, crossing its segment bottom y=${border}. ${safe ? `Set ${segmentPath} to ${requiredTo} to keep the full note inside.` : 'Review the note and neighbouring phase boundaries together; keep the full note and message order.'}`,
        subject: { diagramType: 'sequence', path: `/messages/${index}/note` },
        evidence: { note, lines: boxes.length, messageY: arrowY, segment: { path: segmentPath, from: frame.y, to: border }, requiredTo },
        supportedFixes: safe ? [`set ${segmentPath} to ${requiredTo}`] : [],
      });
    }
  }
  return issues;
}

function frameName(frame) {
  return `${frame.kind || 'frame'} "${frame.id}"`;
}

function frameRecord(frame) {
  return { kind: frame.kind, id: frame.id };
}

function formatPoint(point) {
  return point.map((value) => Math.round(value * 10) / 10).join(', ');
}

function lineSegments(attrs) {
  const start = [numberAttr(attrs, 'x1'), numberAttr(attrs, 'y1')];
  const end = [numberAttr(attrs, 'x2'), numberAttr(attrs, 'y2')];
  if (!isPoint(start) || !isPoint(end)) return [];
  return [{ start, end }];
}

function diagonalStraightSegments(arrow) {
  if (arrow.authoredStraight) return [];
  return arrow.borderSegments.flatMap(({ start, end }, segmentIndex) => (
    isDiagonalSegment({ start, end })
      ? [{ segmentIndex, start, end }]
      : []
  ));
}

function collectLegendBoxes(fragment) {
  const boxes = [];

  for (const match of fragment.matchAll(/<rect\b[^>]*>/gi)) {
    const attrs = parseAttrs(match[0]);
    const x = numberAttr(attrs, 'x');
    const y = numberAttr(attrs, 'y');
    const width = numberAttr(attrs, 'width');
    const height = numberAttr(attrs, 'height');
    if ([x, y, width, height].every(Number.isFinite)) {
      boxes.push({ x1: x, y1: y, x2: x + width, y2: y + height, label: `rect@${x},${y}` });
    }
  }

  for (const match of fragment.matchAll(/<text\b([^>]*)>([\s\S]*?)<\/text>/gi)) {
    const attrs = parseAttrs(match[1]);
    const box = textBox(attrs, stripTags(match[2]).trim(), legendTextWidth);
    if (box) boxes.push(box);
  }

  return boxes;
}

function collectLegendCollisions(arrows, boxes) {
  const collisions = [];
  for (const arrow of arrows) {
    for (const segment of arrow.segments) {
      for (const box of boxes) {
        if (segmentIntersectsBox(segment, padBox(box, 2))) {
          collisions.push({ arrow, box });
        }
      }
    }
  }
  return collisions;
}

// The footprint a legend entry reserves is the renderer's own: textUnits() at
// TEXT_ADVANCE_EM (renderers/shared/legend.mjs). The default estimate below stays
// as it is for the readability projection, which is deliberately conservative.
function legendTextWidth(text, fontSize) {
  const TEXT_ADVANCE_EM = 0.62;
  return Math.max(fontSize, textUnits(text) * fontSize * TEXT_ADVANCE_EM);
}

function textBox(attrs, text, measure = estimatedTextWidth) {
  const x = numberAttr(attrs, 'x');
  const y = numberAttr(attrs, 'y');
  const fontSize = Number.parseFloat(attrs['font-size'] || '10');
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(fontSize)) return null;
  const width = measure(text, fontSize);
  const anchor = attrs['text-anchor'] || 'start';
  let x1 = x;
  if (anchor === 'middle') x1 = x - width / 2;
  if (anchor === 'end') x1 = x - width;
  return {
    x1,
    y1: y - fontSize,
    x2: x1 + width,
    y2: y + fontSize * 0.25,
    label: text || `text@${x},${y}`,
  };
}

// A foreign artifact may author a legal non-zero viewBox origin, so containment
// needs all four numbers; sizing checks read the trailing pair.
function viewBoxRect(svgAttrs) {
  const viewBox = String(svgAttrs.viewbox || '').trim().split(/[\s,]+/).map(Number);
  return viewBox.length === 4 ? viewBox : [Number.NaN, Number.NaN, Number.NaN, Number.NaN];
}

function viewBoxSize(svgAttrs) {
  return viewBoxRect(svgAttrs).slice(2);
}

function hasAttribute(attrs, name) {
  return new RegExp('(?:^|\\s)' + name + '(?:\\s*=|\\s|$)', 'i').test(attrs);
}

function collectDesktopReadability(svgAttrs, fragment, contract) {
  const [viewBoxWidth, viewBoxHeight] = viewBoxSize(svgAttrs);
  const requestedMinimumTextPx = Number.parseFloat(svgAttrs['data-reader-min-text'] || '');
  const entries = [];
  let invalidSemanticText = false;
  const groups = [];
  // Keep the complete ancestry, rather than a node-only stack: an edge can
  // share its context group with its label or nest that group (Sequence).
  for (const match of fragment.matchAll(/<!--[\s\S]*?(?:-->|$)|<!\[CDATA\[[\s\S]*?(?:\]\]>|$)|<text\b([^>]*)>([\s\S]*?)<\/text>|<g\b[^>]*>|<\/g\s*>/gi)) {
    if (match[0].startsWith('<!')) continue;
    if (match[1] === undefined) {
      if (/^<\/g/i.test(match[0])) groups.pop();
      else if (!/\/\s*>$/.test(match[0])) groups.push(parseAttrs(match[0]));
      continue;
    }
    const attrs = parseAttrs(match[1]);
    if (attrs['data-detail'] === 'fine' || groups.some((group) => group['data-detail'] === 'fine')) continue;
    const primary = hasAttribute(match[1], 'data-node-label');
    const boundary = hasAttribute(match[1], 'data-boundary-label');
    const context = attrs['data-detail'] === 'context'
      || groups.some((group) => group['data-detail'] === 'context');
    const nodeOwner = [...groups].reverse().find((group) => group['data-node-id']);
    const edgeOwner = [...groups].reverse().find((group) => group['data-edge-from'] && group['data-edge-to']);
    const owner = primary
      ? { kind: 'node', id: nodeOwner?.['data-node-id'] || null }
      : boundary ? { kind: 'boundary', id: null }
        : context && edgeOwner ? {
          kind: 'edge', id: edgeOwner['data-edge-id'] || null,
          from: edgeOwner['data-edge-from'], to: edgeOwner['data-edge-to'],
        }
          : context && nodeOwner ? { kind: 'node', id: nodeOwner['data-node-id'] }
            : null;
    // A context text with neither semantic owner is legend/fine/loose copy.
    if (!owner) continue;
    const fontSize = Number.parseFloat(attrs['font-size'] || '');
    if (!Number.isFinite(fontSize)) {
      invalidSemanticText = true;
      continue;
    }
    if (fontSize <= 0) invalidSemanticText = true;
    entries.push({
      ...(owner.kind === 'node' && owner.id ? { nodeId: owner.id } : {}),
      owner,
      text: stripTags(match[2]).trim(),
      detail: primary ? 'primary' : boundary ? 'boundary' : owner.kind === 'edge' ? 'edge' : 'context',
      sourceFontPx: fontSize,
    });
  }
  const minimumSourceTextPx = entries.length ? Math.min(...entries.map((entry) => entry.sourceFontPx)) : Number.NaN;
  const eligible = contract === DECLARED_WIDE_READER_CONTRACT
    && ['intrinsic-height', 'width-first'].includes(svgAttrs['data-reader-fit'])
    && Number.isFinite(requestedMinimumTextPx) && requestedMinimumTextPx > 0
    && !invalidSemanticText && entries.length > 0;
  const declared = eligible ? declaredWideReadabilityBudget({
    viewBoxWidth,
    viewBoxHeight,
    minimumSourceTextPx,
    requestedMinimumTextPx,
  }) : null;
  const availableDiagramWidth = declared?.guaranteedSvgWidth ?? DESKTOP_READER_DIAGRAM_WIDTH;
  const budgetBasis = declared ? 'recognized-declared-wide' : 'legacy-930';
  const scale = Number.isFinite(viewBoxWidth) && viewBoxWidth > 0
    ? Math.min(1, availableDiagramWidth / viewBoxWidth) : Number.NaN;
  const projected = entries.map((entry) => ({
    ...entry,
    viewBoxWidth,
    scale,
    projectedFontPx: projectedNodeTextPx(entry.sourceFontPx, viewBoxWidth, availableDiagramWidth),
  }));
  const worst = projected.reduce((current, entry) => (
    !current || entry.projectedFontPx < current.projectedFontPx ? entry : current
  ), null);
  const projectedMinimumTextPx = Number.isFinite(worst?.projectedFontPx) ? worst.projectedFontPx : null;
  const hardFloorMet = Number.isFinite(worst?.projectedFontPx)
    ? worst.projectedFontPx >= MIN_PROJECTED_NODE_TEXT_PX : null;
  const requestedTargetMet = worst && Number.isFinite(requestedMinimumTextPx)
    ? worst.projectedFontPx >= requestedMinimumTextPx : null;
  const evidence = {
    budgetBasis,
    readerContract: contract,
    availableDiagramWidth,
    actualBudgetPx: availableDiagramWidth,
    ...(declared ? {
      actualReaderWidth: declared.actualReaderWidth,
      desiredReaderWidth: declared.desiredReaderWidth,
      viewportCap: declared.viewportCap,
      limit: declared.limit,
    } : { limit: 'legacy' }),
    requestedTargetPx: Number.isFinite(requestedMinimumTextPx) ? requestedMinimumTextPx : null,
    requestedTargetMet,
    hardFloorPx: MIN_PROJECTED_NODE_TEXT_PX,
    hardFloorMet,
    minimumOwner: worst?.owner || null,
    minimumSourceTextPx: worst?.sourceFontPx ?? null,
    minimumProjectedTextPx: projectedMinimumTextPx,
    semanticTextCount: entries.length,
  };
  return { evidence, issue: worst && hardFloorMet === false ? worst : null };
}

function estimatedTextWidth(text, fontSize) {
  let units = 0;
  for (const char of text) units += char.charCodeAt(0) > 255 ? 1.8 : 0.62;
  return Math.max(fontSize, units * fontSize);
}

function properSegmentIntersection(a, b, c, d) {
  const abC = crossProduct(a, b, c);
  const abD = crossProduct(a, b, d);
  const cdA = crossProduct(c, d, a);
  const cdB = crossProduct(c, d, b);
  const epsilon = CROSSING_EPSILON;
  const opposite = (left, right) => (left > epsilon && right < -epsilon) || (left < -epsilon && right > epsilon);
  if (!opposite(abC, abD) || !opposite(cdA, cdB)) return null;
  const denominator = (a[0] - b[0]) * (c[1] - d[1]) - (a[1] - b[1]) * (c[0] - d[0]);
  if (Math.abs(denominator) < epsilon) return null;
  const ab = a[0] * b[1] - a[1] * b[0];
  const cd = c[0] * d[1] - c[1] * d[0];
  return [
    (ab * (c[0] - d[0]) - (a[0] - b[0]) * cd) / denominator,
    (ab * (c[1] - d[1]) - (a[1] - b[1]) * cd) / denominator,
  ];
}

function crossProduct(a, b, c) {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function segmentIntersectsBox(segment, box) {
  const { start, end } = segment;
  if (pointInsideBox(start, box) || pointInsideBox(end, box)) return true;
  const edges = [
    [[box.x1, box.y1], [box.x2, box.y1]],
    [[box.x2, box.y1], [box.x2, box.y2]],
    [[box.x2, box.y2], [box.x1, box.y2]],
    [[box.x1, box.y2], [box.x1, box.y1]],
  ];
  return edges.some(([a, b]) => segmentsIntersect(start, end, a, b));
}

function segmentsIntersect(a, b, c, d) {
  const o1 = orientation(a, b, c);
  const o2 = orientation(a, b, d);
  const o3 = orientation(c, d, a);
  const o4 = orientation(c, d, b);

  if (o1 !== o2 && o3 !== o4) return true;
  if (o1 === 0 && onSegment(a, c, b)) return true;
  if (o2 === 0 && onSegment(a, d, b)) return true;
  if (o3 === 0 && onSegment(c, a, d)) return true;
  if (o4 === 0 && onSegment(c, b, d)) return true;
  return false;
}

function orientation(a, b, c) {
  const value = (b[1] - a[1]) * (c[0] - b[0]) - (b[0] - a[0]) * (c[1] - b[1]);
  if (Math.abs(value) < 1e-9) return 0;
  return value > 0 ? 1 : 2;
}

function onSegment(a, b, c) {
  return b[0] <= Math.max(a[0], c[0]) + 1e-9
    && b[0] + 1e-9 >= Math.min(a[0], c[0])
    && b[1] <= Math.max(a[1], c[1]) + 1e-9
    && b[1] + 1e-9 >= Math.min(a[1], c[1]);
}

function pointInsideBox(point, box) {
  return point[0] >= box.x1 && point[0] <= box.x2 && point[1] >= box.y1 && point[1] <= box.y2;
}

function padBox(box, padding) {
  return {
    ...box,
    x1: box.x1 - padding,
    y1: box.y1 - padding,
    x2: box.x2 + padding,
    y2: box.y2 + padding,
  };
}

// Only geometry/numeric attributes are scanned: authored prose such as node
// tags, <title> text, aria-labels, or data-* attributes may legitimately
// mention "NaN" or "Infinity" without any coordinate being non-finite.
function collectNonFiniteAttrs(svg) {
  const details = [];
  // Numeric references can spell a non-finite token absent from the raw SVG.
  if (!svg.includes('&#') && !/NaN|undefined|Infinity/.test(svg)) return details;
  const stack = [];
  for (const match of svg.matchAll(SVG_TAG_TOKEN)) {
    if (!match[2]) continue;
    const element = match[2].toLowerCase();
    if (match[1]) {
      const index = stack.map(entry => entry.element).lastIndexOf(element);
      if (index >= 0) stack.length = index;
      continue;
    }
    const parent = stack[stack.length - 1];
    const inSvg = element === 'svg'
      || Boolean(parent?.inSvg && !SVG_HTML_INTEGRATION_POINTS.has(parent.element));
    if (inSvg) {
      for (const [name, value, sourceName] of htmlSvgAttrEntries(match[0])) {
        if (!(NUMERIC_ATTRS.has(name) || ELEMENT_NUMERIC_ATTRS.get(element)?.has(name))
            || !NON_FINITE_TOKEN.test(decodeNumericReferences(value))) continue;
        details.push(`${match[2]} ${sourceName}="${value}"`);
      }
    }
    // HTML void elements do not open a context; SVG self-closing tags do not
    // either. A nested <svg> inside foreignObject restores SVG checking.
    // The self-closing test is attribute-aware: a '/' ending an unquoted
    // attribute value is value text, not the self-closing flag.
    if (!(inSvg ? isSelfClosingTag(match[0]) : HTML_VOID_ELEMENTS.has(element))) {
      stack.push({ element, inSvg });
    }
  }
  return details;
}


function numberAttr(attrs, name) {
  return Number.parseFloat(attrs[name]);
}

function isPoint(point) {
  return Array.isArray(point) && point.length === 2 && point.every(Number.isFinite);
}

function stripTags(value) {
  if (!value.includes('<') && !value.includes('&')) return value;
  const decodeText = chunk => (chunk.includes('&') ? decodeHtmlText(chunk) : chunk);
  const parts = [];
  let pos = 0;
  while (pos < value.length) {
    const lt = value.indexOf('<', pos);
    if (lt === -1) {
      parts.push(decodeText(value.slice(pos)));
      break;
    }
    if (lt > pos) parts.push(decodeText(value.slice(pos, lt)));
    if (value.startsWith('<!--', lt)) {
      let end = -1;
      if (value[lt + 4] === '>') end = lt + 5;
      else if (value.startsWith('->', lt + 4)) end = lt + 6;
      else {
        let p = lt + 4;
        while ((p = value.indexOf('--', p)) !== -1) {
          if (value[p + 2] === '>') { end = p + 3; break; }
          if (value[p + 2] === '!' && value[p + 3] === '>') { end = p + 4; break; }
          p += 1;
        }
      }
      pos = end === -1 ? value.length : end;
      continue;
    }
    if (value.startsWith('<![CDATA[', lt)) {
      const end = value.indexOf(']]>', lt + 9);
      if (end === -1) {
        parts.push(value.slice(lt + 9));
        break;
      }
      parts.push(value.slice(lt + 9, end));
      pos = end + 3;
      continue;
    }
    if (value.startsWith('<?', lt) || value.startsWith('<!', lt)) {
      const end = value.indexOf('>', lt + 2);
      pos = end === -1 ? value.length : end + 1;
      continue;
    }
    if (value[lt + 1] === '/') {
      if (!/[A-Za-z]/.test(value[lt + 2] || '')) {
        const end = value.indexOf('>', lt + 2);
        pos = end === -1 ? value.length : end + 1;
        continue;
      }
      let j = lt + 2;
      while (j < value.length && !/[ \t\n\f\r/>]/.test(value[j])) j += 1;
      const gt = endOfTag(value, j);
      if (gt === -1) break;
      pos = gt + 1;
      continue;
    }
    if (/[A-Za-z]/.test(value[lt + 1] || '')) {
      let j = lt + 1;
      while (j < value.length && !/[ \t\n\f\r/>]/.test(value[j])) j += 1;
      const gt = endOfTag(value, j);
      if (gt === -1) break;
      pos = gt + 1;
      continue;
    }
    parts.push('<');
    pos = lt + 1;
  }
  return parts.join('');
}

export function checkRenderOutputFile(input) {
  const file = input === '--stdin' ? '<stdin>' : path.resolve(input);
  let bytes;
  try {
    bytes = fs.readFileSync(input === '--stdin' ? 0 : file);
  } catch (error) {
    const failure = {
      ok: false,
      file,
      checks: [{ name: 'file_readable', ok: false, details: [error.message] }],
    };
    return { status: 1, stdout: '', stderr: `${JSON.stringify(failure, null, 2)}\n` };
  }

  const artifact = { sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.byteLength };
  const html = bytes.toString('utf8');
  const result = checkRenderOutputHtml(html, { file, artifact });
  return { status: result.ok ? 0 : 1, stdout: `${JSON.stringify(result, null, 2)}\n`, stderr: '' };
}

function main(input) {
  if (!input || input === '-h' || input === '--help') {
    console.error('Usage: node scripts/check-render-output.mjs <diagram.html|--stdin>');
    return input ? 0 : 2;
  }

  const result = checkRenderOutputFile(input);
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  return result.status;
}

if (sameEntry(process.argv[1], fileURLToPath(import.meta.url)).status === 'match') {
  // Let large receipts drain when stdout is piped.
  process.exitCode = main(process.argv[2]);
}
