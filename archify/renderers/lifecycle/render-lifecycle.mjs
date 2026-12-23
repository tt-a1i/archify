import { stackedRoutes } from '../shared/stacked-routes.mjs';
import { leaderCaptions } from './leader-captions.mjs';
import { identifierLines, lineSpans } from '../shared/wrapped-lines.mjs';
import { serpentine } from './serpentine.mjs';
import {
  CONNECTOR_CORNER_CLAMP, CONNECTOR_CORNER_RADIUS, JUNCTION_DOT_RADIUS, JUNCTION_HALO_WIDTH, edgeLabelPillAttrs, portDotRoutes,
  portMarkerAttr,
} from '../shared/connector-style.mjs';
import { renderNodeCard } from '../shared/node-card.mjs';
import { rendererEnv, rendererContext } from '../shared/renderer-context.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { esc, renderDefinitions, textUnits } from '../shared/utils.mjs';
import { loadDiagramWithBrandMarks, renderDiagramHtml, writeDiagram } from '../shared/cli.mjs';
import { animateAttr, focusEdgeAttrs, readLabelClipAttr, readLabelPillAttr, svgAccessibleText, svgRootAttrs } from '../shared/svg-semantics.mjs';
import { duplicateDeclarationDiagnostics, throwDiagnosticProblems, withIsolatedDiagnosticRecording } from '../shared/diagnostics.mjs';
import { addCardBackedLabelRepair, addCardBackedSublabelRepair, addEndpointReferenceRepairs, addReferenceBundles, addVerifiedSceneRepair,
  applyRepairChanges, endpointReferenceSearch,
  oneEditAway, referenceProbe, repairOutputIsClean, groupedReferenceDiagnostics } from '../shared/reference-repair.mjs';
import { legendFootprint, resolveLegend, renderLegend as renderResolvedLegend } from '../shared/legend.mjs';
import { availableNodeTextWidth, minimumNodeTextWidth, nodeLabelLayout, twoLineText } from '../shared/text-fit.mjs';
import { brandMarkFor, brandTopRailProblem } from '../shared/brand-marks.mjs';
import { translateMessage as i18nText } from '../shared/i18n.mjs';
import { layoutReportFromSvg } from '../shared/layout-report.mjs';
import { changeEdgeAttrs, changeLegendEntries, changeMarkerDefinitions, changeMarkerFor, changeReviewFor, reviewLegendEntries, renderChangeEdgePrefix, renderChangeLegendSwatch } from '../shared/change-marks.mjs';
import { fixedArrowheadScales, maskCoversArrowhead } from '../shared/arrowhead.mjs';
import { DESKTOP_READABILITY_VIEWPORT, DECLARED_WIDE_REFERENCE_BODY_HORIZONTAL_PX, DECLARED_WIDE_REFERENCE_DIAGRAM_HORIZONTAL_PX } from '../shared/desktop-readability.mjs';
import {
  asArray, collectAmbiguousCorridors, collectRouteRhythmIssues, rectsOverlap, properSegmentIntersection,
  segmentRectClearance, polylineSegments, roundedPath, roundedPathSegments, routePointsValue, arrowClassMap, edgeLabelAccent,
} from '../shared/geometry.mjs';
import { drawnPathRectClearance, visibleCrossings } from '../shared/route-crossings.mjs';
import { prepareRouteInk, routeInkStaysClear } from '../shared/route-proposal-clearance.mjs';
import { terminalGrid } from './terminal-grid.mjs';
import { planUnderpasses } from './lifecycle-underpasses.mjs';
import { LABEL_FONT, LINE_STEP, MAX_WRAP_WIDTH, measureCaption, NOTE_FONT } from './lifecycle-captions.mjs';
import { sameEntry } from '../shared/path-semantics.mjs';

// Lifecycle v3 draws one shape: the main path as a left-to-right row, loops
// back to earlier phases as arcs above it, and every other state (exits,
// waiting or recovery states) below its source, packing wide terminal fans into a grid.
// Geometry is derived from that structure alone; there are no routing controls.

const TEXT = { labelPreferred: 12, labelMinimum: 12, sublabelPreferred: 10, sublabelMinimum: 10, tagPreferred: 10, tagMinimum: 10, step: 10 };
const BASE_STATE_HEIGHT = 64;
const STATE_MIN_W = 140;
const STATE_MAX_W = 220;
const MARGIN_TOP = 28;
const PORT_PAD = 22;
const PORT_STEP = 26;
const CORNER = CONNECTOR_CORNER_RADIUS;
// Leave eight visible pixels on both sides of an inline return caption.
const inlineReturnSpan = rect => rect.width + 2 * (CORNER + 8);
const FRAME_PAD = 10;
const ARC_BASE = 30;
const ARC_STEP = 24;
const TRACK_STEP = 18;
const ROW_GAP = 44;
const LABEL_GAP = 6;
const CLEARANCE = 5;
const SPACING_ROUNDS = 5;

const typeClass = {
  start: 'c-frontend', active: 'c-frontend', waiting: 'c-cloud', decision: 'c-database',
  success: 'c-backend', failure: 'c-security', neutral: 'c-external', external: 'c-external',
};
// Ordinary states carry no default sigil, so the ones a reader should
// notice (waiting, decision, outcomes, external) stand out. An ordinary state
// that ends the lifecycle is still an outcome and gets a stop sigil.
const QUIET_TYPES = new Set(['start', 'active', 'neutral']);
const textClass = {
  start: 't-frontend', active: 't-frontend', waiting: 't-cloud', decision: 't-database',
  success: 't-backend', failure: 't-security', neutral: 't-muted', external: 't-muted',
};

function compileLifecycle(lifecycle, { template, sourceEvidence, qualityProfile, discoverFixes = true, fit = 'normal' }) {
  const compactSpine = fit !== 'normal';
  const layered = fit === 'layered';
  const packed = fit === 'packed';
  const shortRows = fit === 'shortRows';
  const fitSublabels = fit === 'fitSublabels';
  const fonts = fitSublabels ? { ...TEXT, sublabelPreferred: 9, sublabelMinimum: 8 } : TEXT;
  const fullContext = fit === 'fullContext' || layered || fitSublabels;
  const reflow = fit === 'reflow' || fullContext || packed || shortRows;
  const MARGIN_X = fullContext ? 40 : 56;
  const framePad = reflow ? 18 : FRAME_PAD;
  const transitions = asArray(lifecycle.transitions);
  const mainPath = asArray(lifecycle.mainPath);
  const states = new Map(asArray(lifecycle.states).map((state) => [state.id, { ...state }]));
  const groupLabels = new Map(asArray(lifecycle.groups).map((group) => [group.id, group.label]));
  const spineIndex = new Map(mainPath.map((id, index) => [id, index]));
  const onSpine = (id) => spineIndex.has(id);
  const outgoing = new Set(transitions.map((transition) => transition.from));
  const isFinal = (state) => !outgoing.has(state.id);
  const changeReview = changeReviewFor({ nodes: asArray(lifecycle.states), edges: transitions });
  const legendEntries = legendCatalog();
  const transitionMarkerScales = fixedArrowheadScales(changeMarkerDefinitions(changeReview, { connector: true }));

  let STATE_H = BASE_STATE_HEIGHT;
  const wrapped = new Map();
  validateStructure();

  // ---------------------------------------------------------------- measure

  function stateLabels(state) {
    const icon = state.icon ?? (QUIET_TYPES.has(state.type) ? (isFinal(state) ? 'stop' : 'none') : undefined);
    const layout = nodeLabelLayout(state, fonts, { icon });
    // Detail rows need a full line of clearance at fractional zoom.
    const { sublabel, tag } = layout.rows;
    if (sublabel && tag) tag.y = sublabel.y + 1.5 * tag.font;
    const lines = wrapped.get(state.id);
    if (lines) {
      let offset = -lines.size * 8.5;
      for (const key of ['title', 'sublabel', 'tag']) {
        if (!layout.rows[key]) continue;
        if (lines.has(key)) {
          const { parts, preferredWidth, advance } = lines.get(key);
          Object.assign(layout.rows[key], { parts, leading: 17, preferredWidth, advance, length: null });
          layout.rows[key].y += 8.5;
        }
        layout.rows[key].y += offset;
        if (lines.has(key)) offset += 17;
      }
    }
    return layout;
  }

  function preferredWidth(state) {
    const { rows, secondaryInset } = stateLabels({ ...state, width: STATE_MAX_W, height: STATE_H });
    // A main path keeps its compact width: a long context line may use the
    // space below the icon rather than widen every gap.
    const need = (row, inset = 0) => row ? row.preferredWidth + STATE_MAX_W - row.limit - inset : 0;
    const minWidth = !reflow ? STATE_MIN_W : onSpine(state.id) && !packed && !fullContext ? 124 : 104;
    const inset = fullContext ? secondaryInset : 0;
    const detail = need(rows.sublabel, inset);
    return Math.ceil(Math.max(minWidth, need(rows.title), need(rows.tag, inset),
      fitSublabels ? Math.min(STATE_MAX_W, detail) : detail));
  }

  // Keep three-row cards within their usual width by wrapping details at
  // whole words. Reserve the extra baselines before computing any ports.
  for (const state of states.values()) {
    if (!state.tag) continue;
    const { rows } = stateLabels({ ...state, width: STATE_MAX_W, height: BASE_STATE_HEIGHT });
    const lines = new Map();
    for (const key of ['sublabel', 'tag']) {
      const row = rows[key];
      if (!row?.length) continue;
      const split = twoLineText(row, row.font, row.font, row.font, /\s+/gu);
      if (split) lines.set(key, split);
    }
    if (lines.size) {
      wrapped.set(state.id, lines);
      STATE_H = Math.max(STATE_H, BASE_STATE_HEIGHT + 17 * lines.size);
    }
  }
  for (const state of states.values()) {
    state.width = preferredWidth(state);
    state.height = STATE_H;
  }
  const smallestText = fitSublabels
    ? Math.min(LABEL_FONT, ...[...states.values()].map(state => stateLabels(state).rows.sublabel?.font ?? Infinity))
    : Math.min(LABEL_FONT, TEXT.sublabelMinimum);
  // State text is already at its minimum, so the reader cannot scale it down.
  const readableWidthBudget = DESKTOP_READABILITY_VIEWPORT.width - DECLARED_WIDE_REFERENCE_BODY_HORIZONTAL_PX
    - DECLARED_WIDE_REFERENCE_DIAGRAM_HORIZONTAL_PX;

  const hasLabel = (transition) => Boolean(transition.label || transition.note);

  // ---------------------------------------------------------------- classify

  // The first forward transition between consecutive main-path states is the
  // row itself; any other main-path pair is an arc above the row.
  const spineEdges = new Map();
  for (const transition of transitions) {
    const from = spineIndex.get(transition.from);
    const to = spineIndex.get(transition.to);
    if (from !== undefined && to === from + 1 && !spineEdges.has(from)) spineEdges.set(from, transition);
  }
  const mainPathStateWidth = mainPath.reduce((sum, id) => sum + states.get(id).width, 0);
  const roomPerStep = Math.floor((readableWidthBudget - 2 * MARGIN_X - mainPathStateWidth) / Math.max(1, mainPath.length - 1)) - 26;
  const captions = new Map(transitions.map(edge => {
    const isStep = spineEdges.get(spineIndex.get(edge.from)) === edge;
    if (!reflow) {
      const natural = measureCaption(edge);
      // Keep the visible trigger intact. Notes between states have less room
      // than branch notes, which only need wrapping to prevent long detours.
      const limit = Math.max(isStep ? 160 : MAX_WRAP_WIDTH, natural.read.width);
      return [edge, edge.note && natural.width > limit ? measureCaption(edge, limit) : natural];
    }
    const cap = isStep ? Math.min(200, Math.max(84, roomPerStep))
      : onSpine(edge.from) && onSpine(edge.to) ? 200
        : Math.min(200, Math.max(104, 36 + (textUnits(edge.note || '') / 5) * NOTE_FONT * 0.6));
    return [edge, measureCaption(edge, layered ? Math.min(144, cap) : cap)];
  }));
  const labelBox = edge => captions.get(edge);
  const needsSpineClearance = reflow || [...spineEdges.values()].some(edge => labelBox(edge).notes.length > 1);
  const minimumSpineGaps = mainPath.slice(0, -1).map((_, index) => {
    const edge = spineEdges.get(index);
    return (edge && hasLabel(edge) ? labelBox(edge).width : 0) + 26;
  });
  const spineFloorPx = 2 * MARGIN_X + mainPathStateWidth + minimumSpineGaps.reduce((sum, gap) => sum + gap, 0);

  // Every other state sits in a row below the main path at its distance from
  // it, so each transition stays within one row or joins two adjacent rows.
  const depth = new Map(mainPath.map((id) => [id, 0]));
  for (let frontier = [...mainPath]; frontier.length;) {
    const next = [];
    for (const id of frontier) {
      for (const transition of transitions) {
        const other = transition.from === id ? transition.to : transition.to === id ? transition.from : null;
        if (other && states.has(other) && !depth.has(other)) {
          depth.set(other, depth.get(id) + 1);
          next.push(other);
        }
      }
    }
    frontier = next;
  }
  for (const id of states.keys()) if (!depth.has(id)) depth.set(id, 1);
  const depthOf = (id) => depth.get(id);
  const rowCount = Math.max(...depth.values()) + 1;
  const rows = Array.from({ length: rowCount }, (_, row) => (row === 0
    ? mainPath.map((id) => states.get(id))
    : [...states.values()].filter((state) => depthOf(state.id) === row)));
  const offStates = rows.slice(1).flat();
  const lowerBudget = readableWidthBudget - 2 * MARGIN_X;
  const grid = !compactSpine && rows[1]?.reduce((w, state) => w + state.width + ROW_GAP, -ROW_GAP) > lowerBudget
    ? terminalGrid(rows[1], transitions, lowerBudget, ROW_GAP, STATE_H) : null;
  const slots = new Map(grid?.slots.map(slot => [slot.state.id, slot]));

  const kindOf = new Map(transitions.map((transition) => {
    const [from, to] = [depthOf(transition.from), depthOf(transition.to)];
    if (from === 0 && to === 0) return [transition, spineEdges.get(spineIndex.get(transition.from)) === transition ? 'spine' : 'arc'];
    return [transition, from === to ? 'same' : 'between'];
  }));
  const ofKind = (kind) => transitions.filter((transition) => kindOf.get(transition) === kind);

  // Exits that leave several main-path phases for one state are drawn once:
  // from a composite frame around consecutive phases, or from a shared bus.
  const downByTarget = new Map();
  for (const transition of ofKind('between')) {
    if (depthOf(transition.from) !== 0) continue;
    if (!downByTarget.has(transition.to)) downByTarget.set(transition.to, []);
    downByTarget.get(transition.to).push(transition);
  }
  // A merged exit promises one meaning. Only a target with one eligible
  // complete-signature bucket joins a bracket; all other exits stay singles.
  const exitSignature = (transition) => [transition.label ?? '', transition.note ?? '', variantOf(transition)].join('\u0000');
  const brackets = new Map();
  for (const [target, list] of downByTarget) {
    const buckets = new Map();
    for (const transition of list) {
      const signature = exitSignature(transition);
      if (!buckets.has(signature)) buckets.set(signature, []);
      buckets.get(signature).push(transition);
    }
    const eligible = [...buckets.values()].filter((bucket) => new Set(bucket.map((transition) => transition.from)).size >= 2);
    if (eligible.length !== 1) continue;
    const [group] = eligible;
    const sources = [...new Set(group.map((transition) => transition.from))].sort((a, b) => spineIndex.get(a) - spineIndex.get(b));
    const key = sources.join('\u0000');
    if (!brackets.has(key)) brackets.set(key, { key, sources, targets: [], transitions: [] });
    brackets.get(key).targets.push(target);
    brackets.get(key).transitions.push(...group);
  }
  const bracketOf = new Map();
  for (const bracket of brackets.values()) {
    for (const transition of bracket.transitions) bracketOf.set(transition, bracket);
  }
  // Consecutive main-path phases form a composite state: one frame around them
  // and one exit per target, like a UML superstate transition. Frames never
  // partially overlap; such a bracket keeps a shared bus under its phases.
  const frameSpans = [];
  for (const bracket of brackets.values()) {
    const indexes = bracket.sources.map((id) => spineIndex.get(id));
    const lo = Math.min(...indexes);
    const hi = Math.max(...indexes);
    if (hi - lo + 1 !== indexes.length || frameSpans.some((span) => span.lo <= hi && lo <= span.hi)) continue;
    bracket.frame = { lo, hi };
    frameSpans.push(bracket.frame);
  }
  const bracketTargets = new Map();
  for (const bracket of brackets.values()) for (const target of bracket.targets) bracketTargets.set(target, bracket);

  // ---------------------------------------------------------------- layout

  // Each round tries ports pulled toward their partners and ports spread evenly,
  // and keeps the placed layout with the fewest bends and short jogs.
  const canReflow = !compactSpine && transitions.length <= 80;
  function fitBranches(maxLength = Infinity) {
    // With three or more gaps, budgeting for a long vertical caption in
    // every gap can push a whole row off screen. Try the shorter tracks
    // first, with the same ink, label and arrowhead checks as full spacing.
    const modes = [];
    if (rowCount >= 4) modes.push('shortRows');
    if (asArray(lifecycle.states).some(state => state.sublabel)) modes.push('fullContext');
    modes.push('reflow', 'packed');
    if (canCallOut) modes.push('layered');
    for (const mode of modes) {
      const fitted = fitCandidate(mode);
      if (fitted && fitted.length <= maxLength) return fitted;
    }
  }
  // Do not widen rows five times when even the minimum spine cannot fit.
  // A long caption can itself be the entire reason the spine is too
  // wide. Reserve an ordinary port gap and float just that caption.
  const leaderGap = minimumSpineGaps.indexOf(Math.max(...minimumSpineGaps));
  const canCallOut = canReflow && rendererEnv().ARCHIFY_AUTOMATIC_REFLOW === '1';
  const foldOneGap = canCallOut && minimumSpineGaps[leaderGap] > 72
    && spineFloorPx - minimumSpineGaps[leaderGap] + 72 <= readableWidthBudget;
  if (!foldOneGap && canReflow && spineFloorPx > readableWidthBudget) {
    const fitted = fitBranches();
    if (fitted) return fitted;
  }
  const tightRows = grid || shortRows || (rowCount >= 4 && lifecycle.cards?.length);
  const compactTracks = { drop: STATE_H / 2, firstTrack: PORT_PAD };
  const baseSpacing = {
    spineGap: compactSpine ? 40 : 72, rowGap: ROW_GAP,
    ...(tightRows ? compactTracks : { drop: 58, firstTrack: 34 }),
  };
  let spacing = baseSpacing;
  let geometry;
  let round0Geometry;
  // Labels that could not be placed at tighter spacing and prompted retries.
  const spacingWideners = new Set();
  function layoutWithPorts(options, firstRound = false) {
    const candidates = ['partner', 'even'].map((ports) => ({ ports, ...layout({ ...options, ports }) }));
    const placed = candidates.filter((candidate) => !candidate.unplacedLabels.length);
    const best = placed.sort((a, b) => routeCost(a.routes) - routeCost(b.routes))[0] || candidates[0];
    if (firstRound && !placed.length) {
      const closest = [...candidates].sort((a, b) => a.unplacedLabels.length - b.unplacedLabels.length)[0];
      for (const transition of closest.unplacedLabels) spacingWideners.add(transition);
    }
    // Try only a shorter descent on multi-row branches. Reuse the winning
    // ports and horizontal spacing so straight rollback paths stay straight.
    if (firstRound && canReflow && !tightRows && rowCount >= 3 && placed.length) {
      const shorter = layout({ ...options, ...compactTracks, ports: best.ports, avoidMarkers: true });
      if (shorter.contentBottom < best.contentBottom && widthFor(shorter) <= widthFor(best)
          && routeCost(shorter.routes) <= routeCost(best.routes) && clearLayout(shorter)) return shorter;
      return layout({ ...options, ports: best.ports });
    }
    // layout() positions the shared states, so restore the first plan if it won.
    return best === candidates.at(-1) ? best : layout({ ...options, ports: best.ports });
  }
  for (let round = 0; round < (shortRows ? 3 : SPACING_ROUNDS); round += 1) {
    geometry = layoutWithPorts(spacing, round === 0);
    if (round === 0) round0Geometry = geometry;
    if (!geometry.unplacedLabels.length) break;
    const nextSpineGap = spacing.spineGap + 28;
    // The canvas includes this whole row. Widening beyond its text budget
    // cannot succeed; keep its current gaps while other spacing still grows.
    const nextMainPathWidth = MARGIN_X * 2 + mainPathStateWidth
      + minimumSpineGaps.reduce((sum, minimum) => sum + Math.max(nextSpineGap, minimum), 0);
    spacing = { spineGap: nextMainPathWidth > readableWidthBudget ? spacing.spineGap : nextSpineGap,
      rowGap: spacing.rowGap + 28, drop: spacing.drop + 14, firstTrack: spacing.firstTrack + (shortRows ? 0 : 6) };
  }

  // More vertical spacing cannot free a caption trapped between parallel
  // legs. Before discarding a compact layout, offset just those branches
  // at the original row spacing. The full scene still has to pass below.
  if (reflow && geometry.unplacedLabels.some(edge => kindOf.get(edge) === 'between')) {
    geometry = layoutWithPorts({ ...baseSpacing, blocked: new Set(geometry.unplacedLabels) });
  }

  if (!reflow && geometry.unplacedLabels.length) {
    const originalFailureGeometry = geometry;
    const originalStates = [...states.values()].map(state => ({ ...state }));
    geometry = retryLabelClearance(round0Geometry) ?? originalFailureGeometry;
    if (geometry === originalFailureGeometry) {
      for (const state of originalStates) Object.assign(states.get(state.id), state);
    }
  }

  function retryLabelClearance(initialGeometry) {
    const minMainPathWidth = 2 * MARGIN_X + mainPathStateWidth
      + minimumSpineGaps.reduce((sum, gap) => sum + Math.max(baseSpacing.spineGap, gap), 0);
    if (minMainPathWidth > readableWidthBudget) return null;

    const spineGaps = [...minimumSpineGaps];
    const { spineGap } = baseSpacing;
    for (const edge of initialGeometry.unplacedLabels) {
      const from = spineIndex.get(edge.from);
      const to = spineIndex.get(edge.to);
      if (kindOf.get(edge) !== 'arc' || Math.abs(from - to) !== 1) continue;
      const [p, q] = initialGeometry.routes.get(edge).points.slice(1, 3);
      const delta = labelBox(edge).width + 2 * CORNER - Math.abs(p[0] - q[0]);
      if (delta <= 0) continue;
      const index = Math.min(from, to);
      const baseGap = Math.max(spineGap, minimumSpineGaps[index]);
      const requiredGap = Math.ceil(baseGap + delta);
      const widerGap = Math.max(spineGaps[index], requiredGap);
      const width = 2 * MARGIN_X + mainPathStateWidth + spineGaps.reduce(
        (sum, gap, i) => sum + Math.max(spineGap, i === index ? widerGap : gap), 0);
      if (width <= readableWidthBudget) spineGaps[index] = widerGap;
    }

    let retrySpacing = baseSpacing;
    for (let round = 0; round < SPACING_ROUNDS; round += 1) {
      const options = { ...retrySpacing, spineGaps, clearanceRetry: true };
      const candidates = ['partner', 'even'].map(ports => ({ ports, ...layout({ ...options, ports }) }));
      const best = candidates.filter(candidate => !candidate.unplacedLabels.length
          && Math.max(640, Math.ceil(candidate.contentRight + MARGIN_X)) <= readableWidthBudget)
        .sort((a, b) => routeCost(a.routes) - routeCost(b.routes))[0];
      if (best) return best === candidates.at(-1) ? best : layout({ ...options, ports: best.ports });
      const nextSpineGap = retrySpacing.spineGap + 28;
      const nextWidth = 2 * MARGIN_X + mainPathStateWidth
        + spineGaps.reduce((sum, gap) => sum + Math.max(nextSpineGap, gap), 0);
      retrySpacing = {
        spineGap: nextWidth <= readableWidthBudget ? nextSpineGap : retrySpacing.spineGap,
        rowGap: retrySpacing.rowGap + 28,
        drop: retrySpacing.drop + 14,
        firstTrack: retrySpacing.firstTrack + 6,
      };
    }
    return null;
  }

  function routeLength(routes) {
    let length = 0;
    for (const { points } of routes.values()) {
      for (let i = 1; i < points.length; i++) {
        length += Math.abs(points[i][0] - points[i - 1][0]) + Math.abs(points[i][1] - points[i - 1][1]);
      }
    }
    return length;
  }

  function routeCost(routes) {
    let cost = 0;
    for (const { points } of routes.values()) {
      cost += Math.max(0, points.length - 2) * 10;
      for (let index = 1; index < points.length; index += 1) {
        const run = Math.abs(points[index][0] - points[index - 1][0]);
        if (points.length > 2 && Math.abs(points[index][1] - points[index - 1][1]) < 0.5) cost += run * 0.1 + (run < 30 ? 40 : 0);
      }
    }
    return cost;
  }

  function terminalExitBypass(scene, viewBox, heightFor) {
    if (rowCount < 2 || transitions.length > 80 || scene.unplacedLabels.length) return null;
    const eligible = ofKind('between').filter(transition => !bracketOf.has(transition)
      && !outgoing.has(transition.to) && depthOf(transition.to) === rowCount - 1
      && depthOf(transition.from) === rowCount - 2);
    if (!eligible.length) return null;

    const drawn = new Map([...scene.routes].map(([transition, route]) => [transition, drawnTransition(transition, route.points)]));
    const proposals = [];
    const rail = scene.contentBottom + 28;
    const distance = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]);
    for (const transition of eligible) {
      const peers = [...drawn].filter(([other]) => other !== transition);
      const crossings = path => peers.map(([, peer]) => visibleCrossings(path, peer.path).length);
      const before = crossings(drawn.get(transition).path);
      if (before.reduce((sum, count) => sum + count, 0) < 3) continue;
      const from = states.get(transition.from);
      const to = states.get(transition.to);
      const [startX, startY] = scene.routes.get(transition).points[0];
      const end = [to.cx, to.y + to.height];
      const portIsFree = (id, [x, y]) => peers.every(([other]) => {
        const { points } = scene.routes.get(other);
        return [[other.from, points[0]], [other.to, points.at(-1)]].every(([node, [px, py]]) =>
          node !== id || py !== y || Math.abs(px - x) >= 16);
      });
      if (!portIsFree(to.id, end)) continue;
      for (const x of new Set([startX, from.x + PORT_PAD, from.x + from.width - PORT_PAD])) {
        const start = [x, startY];
        if (!portIsFree(from.id, start)) continue;
        const points = [start, [x, rail], [end[0], rail], end];
        const lengths = points.slice(1).map((point, index) => distance(point, points[index]));
        if (lengths.some(length => length < 16) || lengths.reduce((sum, length) => sum + length, 0) > distance(start, end) * 1.35) continue;
        const ink = drawnTransition(transition, points);
        const after = crossings(ink.path);
        const reduction = before.reduce((sum, count, index) => sum + count - after[index], 0);
        if (reduction > 0 && after.every((count, index) => count <= before[index])) {
          proposals.push({ transition, points, ink, reduction });
        }
      }
    }

    const stateRight = Math.max(...[...states.values()].map(state => state.x + state.width));
    proposals.sort((left, right) => right.reduction - left.reduction);
    for (const { transition, points, ink } of proposals.slice(0, 4)) {
      const routes = new Map(scene.routes);
      routes.set(transition, { points, segment: 1, labelMode: 'above' });
      const placed = placeLabels({ routes, contentRight: stateRight });
      if (placed.unplacedLabels.length) continue;
      const labels = [...placed.placedLabels.values()];
      const contentRight = Math.max(stateRight, ...labels.map(label => label.x + label.width));
      if (contentRight > scene.contentRight) continue;
      const contentBottom = Math.max(rail, ...labels.map(label => label.y + label.height));
      const candidate = { ...scene, ...placed, routes, contentRight, contentBottom };
      const candidateViewBox = [viewBox[0], heightFor(contentBottom)];
      const paths = new Map(drawn).set(transition, ink);
      if (routeSceneIsClear(candidate, candidateViewBox, paths, transition)) return candidate;
    }
    return null;
  }

  function drawnTransition(transition, points) {
    const stroke = transitionStrokeWidth(transition);
    const [, marker] = arrowClassMap[variantOf(transition)] || arrowClassMap.default;
    const markerScale = transitionMarkerScales.get(changeMarkerFor(transition, marker, changeReview)) ?? stroke;
    return prepareRouteInk(roundedPathSegments(points, CORNER, CONNECTOR_CORNER_CLAMP), stroke + 4, markerScale);
  }

  function routeSceneIsClear(scene, [width, height], paths, changedRoute) {
    // Lifecycle uses intrinsic-height Reader fit. Its text budget depends on canvas width.
    if (width > readableWidthBudget || !Number.isFinite(height)) return false;
    const contains = ({ x, y, width: w, height: h }, inset = 0) =>
      x >= inset && y >= inset && x + w <= width - inset && y + h <= height - inset;
    const boxes = [...states.values()];
    const junctions = scene.junctions.map(([x, y, bracket]) => ({ x: x - 2.6, y: y - 2.6, width: 5.2, height: 5.2, bracket }));
    const initial = states.get(mainPath[0]);
    const initialMarker = { x: initial.x - 30.5, y: initial.cy - 4.5, width: 29.5, height: 9 };
    const labelObstacles = [...boxes, ...junctions, initialMarker];
    const fixed = [...labelObstacles, ...scene.frames];
    if (fixed.some(box => !contains(box))) return false;
    const routedRelations = [...scene.routes].map(([edge, route]) => ({
      relation: { ...edge, junction: route.bracket?.key }, points: route.points,
    }));
    if (collectRouteRhythmIssues({ routedRelations }).length
        || collectAmbiguousCorridors({ routedRelations, includeSharedEndpoints: () => true }).length) return false;

    const labels = [...scene.placedLabels];
    const ownsLabel = (edge, owner) => {
      const route = scene.routes.get(owner);
      return owner === edge || (route.bracket && route.bracket === scene.routes.get(edge).bracket && owner.to === edge.to);
    };
    const clears = (path, rect, gap) => drawnPathRectClearance(path, rect, gap) + 0.0001 >= gap;
    const entries = [...paths];
    // A terminal bypass checks its changed route against peers. A self-loop
    // retry lays out the whole diagram again, so every pair must be clear.
    for (const [index, [edge, ink]] of entries.entries()) {
      const [left, top, right, bottom] = ink.path.bounds;
      if (!contains({ x: left, y: top, width: right - left, height: bottom - top }, ink.stroke / 2)
          || (ink.marker && !contains(ink.marker.bounds))) return false;
      if (changedRoute && changedRoute !== edge) continue;
      const edgeRoute = scene.routes.get(edge);
      const foreignJunctions = edgeRoute.bracket ? junctions.filter(j => j.bracket !== edgeRoute.bracket) : junctions;
      const obstacles = [...boxes, ...foreignJunctions, initialMarker, ...(changedRoute ? scene.frames : [])];
      const frame = edgeRoute.sourceFrame;
      // A shared exit starts on the frame itself. Test it as an endpoint,
      // including the full clearance check on every segment after the first.
      if (frame) obstacles.push({ ...frame, id: edge.from });
      if (!routeInkStaysClear({
        ink, from: edge.from, to: edge.to,
        nodes: obstacles, frames: changedRoute ? [] : scene.frames.filter(rect => rect !== frame),
        labels: labels.map(([owner, rect]) => ({
          rect, belongsToRoute: ownsLabel(edge, owner), mayInterrupt: rect.onRoute,
        })),
      })) return false;
      const peers = changedRoute ? entries : entries.slice(index + 1);
      for (const [other, peer] of peers) {
        if (other === edge) continue;
        const otherRoute = scene.routes.get(other);
        const sharedBracket = Boolean(edgeRoute.bracket && edgeRoute.bracket === otherRoute.bracket);
        if (sharedBracket && edge.to === other.to) continue;
        if ((!changedRoute && !sharedBracket && visibleCrossings(ink.path, peer.path, 1).length)
            || (!sharedBracket && !clears(peer.path, ink.marker.bounds, peer.stroke / 2))
            || (peer.marker && ((!sharedBracket && !clears(ink.path, peer.marker.bounds, ink.stroke / 2))
              || maskCoversArrowhead(peer.marker.bounds, ink.marker)
              || (!changedRoute && maskCoversArrowhead(ink.marker.bounds, peer.marker))))) return false;
      }
    }
    for (const [index, [owner, rect]] of labels.entries()) {
      if (!contains(rect) || labelObstacles.some(box => rectsOverlap(rect, box, 4))
          || labels.slice(index + 1).some(([, other]) => rectsOverlap(rect, other, 4))) return false;
      for (const [edge, { path, marker }] of paths) {
        if (maskCoversArrowhead(rect, marker) || ((!ownsLabel(edge, owner) || !rect.onRoute) && !clears(path, rect, 4))) return false;
      }
    }
    return true;
  }

  function layout({
    spineGap, rowGap, drop, firstTrack, ports: portMode,
    spineGaps = minimumSpineGaps, clearanceRetry = false, topSelfLoops = null,
    loopLanes = false, leftPad = 0, rightPad = 0, blocked, avoidMarkers = compactSpine || needsSpineClearance,
  }) {
    // Main-path x positions: each gap fits its row label.
    let cursor = MARGIN_X;
    mainPath.forEach((id, index) => {
      const state = states.get(id);
      state.x = cursor;
      state.cx = cursor + state.width / 2;
      cursor += state.width + Math.max(spineGap, spineGaps[index] ?? 26);
    });
    for (let row = 1; row < rowCount; row += 1) placeRow(row, rowGap, blocked);

    // Shift horizontally so the leftmost element keeps the margin.
    const minX = Math.min(...[...states.values()].map((state) => state.x));
    if (reflow) {
      // Offset the diagram only within spare horizontal room. An outer
      // return can then carry a short caption on its left.
      const slack = readableWidthBudget - Math.max(...[...states.values()].map(s => s.x + s.width)) - MARGIN_X;
      leftPad = Math.max(0, Math.min(14, slack / 2));
    }
    const dx = MARGIN_X - minX + leftPad;
    for (const state of states.values()) { state.x += dx; state.cx += dx; }

    if (reflow) {
      topSelfLoops = new Set(ofKind('arc').filter(edge => edge.from === edge.to && hasLabel(edge)));
      loopLanes = true;
      clearanceRetry = true;
    }
    const arcs = assignArcHeights(clearanceRetry, topSelfLoops, loopLanes);
    const spineClearance = needsSpineClearance ? Math.max(0, ...ofKind('spine').map(edge =>
      labelBox(edge).height + LABEL_GAP - STATE_H / 2)) : 0;
    const frameClearance = reflow && frameSpans.length ? framePad : 0;
    for (const arc of arcs) arc.rise += spineClearance + frameClearance;
    const minSpineTop = needsSpineClearance ? MARGIN_TOP + Math.max(spineClearance, ...arcs.map(arc =>
      arc.rise + (topSelfLoops?.has(arc.transition) ? LABEL_GAP + arc.labelHeight : arc.labelHeight / 2)))
      : MARGIN_TOP + Math.max(0, ...arcs.map(arc => arc.rise)) + (arcs.some(arc => hasLabel(arc.transition)) ? 12 : 0);

    const spineTop = Math.max(minSpineTop, ...arcs.filter(arc => arc.short)
      .map(arc => arc.rise + arc.labelHeight + LABEL_GAP + 4));
    const ports = new Map();
    const portOf = (id, side, key) => ports.get(`${id}|${side}`)?.get(key);
    const requestPort = (id, side, key, otherX, order) => {
      const slot = `${id}|${side}`;
      if (!ports.has(slot)) ports.set(slot, new Map());
      if (!ports.get(slot).has(key)) ports.get(slot).set(key, { key, otherX, order, x: 0 });
    };
    const cx = (id) => states.get(id).cx;

    // Connectors cross the gap below row `gap`: single transitions between two
    // rows, composite frame exits, shared buses, and loops between two
    // non-adjacent states of one row.
    const connectors = [];
    for (const transition of ofKind('between')) {
      if (bracketOf.has(transition)) continue;
      const down = depthOf(transition.from) < depthOf(transition.to);
      const upperId = down ? transition.from : transition.to;
      const lowerId = down ? transition.to : transition.from;
      connectors.push({ kind: 'single', transition, down, upperId, lowerId, gap: depthOf(upperId), order: transitions.indexOf(transition) });
    }
    const frames = [];
    for (const bracket of brackets.values()) {
      const order = transitions.indexOf(bracket.transitions[0]);
      if (!bracket.frame) {
        connectors.push({ kind: 'bracket', bracket, gap: 0, order });
        continue;
      }
      const first = states.get(mainPath[bracket.frame.lo]);
      const last = states.get(mainPath[bracket.frame.hi]);
      const rect = { x: first.x - framePad, y: spineTop - framePad - spineClearance,
        width: last.x + last.width - first.x + framePad * 2, height: STATE_H + framePad * 2 + spineClearance };
      frames.push(rect);
      for (const target of bracket.targets) connectors.push({ kind: 'frame', bracket, rect, lowerId: target, gap: 0, order });
    }
    // Neighbours in one lower row connect side to side; others loop underneath.
    const rowOrder = rows.map((list) => [...list].sort((a, b) => a.x - b.x).map((state) => state.id));
    const adjacent = transition => {
      const order = rowOrder[depthOf(transition.from)];
      if (Math.abs(order.indexOf(transition.from) - order.indexOf(transition.to)) !== 1) return false;
      if (!reflow || !hasLabel(transition)) return true;
      // A compact row can still have room between two neighbours.
      // Keeping both directions on their facing sides avoids interleaved
      // loops and leaves the bottom ports free for the next row.
      const a = states.get(transition.from), b = states.get(transition.to);
      const gap = Math.abs(a.cx - b.cx) - (a.width + b.width) / 2;
      return gap >= labelBox(transition).width + 2 * CORNER;
    };
    // Side labels ride on the line for groups of three or more. Reserve their
    // actual height before placing rows: horizontal gap growth cannot clear a
    // label trapped between two full-width parallel strokes.
    const sideGroups = new Map();
    for (const transition of ofKind('same')) {
      if (!adjacent(transition)) {
        connectors.push({ kind: 'loop', transition, gap: depthOf(transition.from), order: transitions.indexOf(transition) });
        continue;
      }
      const key = [transition.from, transition.to].sort().join('\u0000');
      if (!sideGroups.has(key)) sideGroups.set(key, []);
      sideGroups.get(key).push(transition);
    }
    const sideLanes = [];
    const rowHeights = rows.map(() => STATE_H);
    for (const group of sideGroups.values()) {
      const rightward = (transition) => states.get(transition.from).x < states.get(transition.to).x;
      const ordered = [...group.filter(rightward), ...group.filter((transition) => !rightward(transition))];
      if (ordered.length > 5) {
        const message = `${ordered.length} transitions between the neighbouring states "${ordered[0].from}" and "${ordered[0].to}" cannot spread apart on the shared edge; at most five stay legible.`;
        throwDiagnosticProblems('Lifecycle validation failed', [message], {
          subject: { diagramType: 'lifecycle' },
          diagnostics: [structureProblem('lifecycle/crowded-side-transitions', message,
            { collection: 'transitions', from: ordered[0].from, to: ordered[0].to },
            ['merge the triggers into one transition label'])],
        });
      }
      // A tall note only needs clearance from its immediate neighbours.
      // Send overflow down a separate return rail instead of stretching
      // every card in the row to accommodate the largest caption.
      const row = depthOf(ordered[0].from);
      const limit = Math.min(...rows[row].map(heightLimit));
      const offsets = [0];
      const heights = ordered.map(edge => hasLabel(edge) ? labelBox(edge).height : 0);
      for (let i = 1; i < ordered.length; i++) {
        const a = heights[i - 1], b = heights[i];
        const pitch = ordered.length === 2 ? 20 : Math.max(Math.min(20, 48 / (ordered.length - 1)),
          Math.max(a, b) / 2 + CLEARANCE, a && b ? (a + b) / 2 + 4 : 0);
        if (offsets.at(-1) + pitch + 16 > limit) {
          for (const transition of ordered.splice(i)) {
            connectors.push({ kind: 'loop', transition, gap: row, order: transitions.indexOf(transition) });
          }
          break;
        }
        offsets.push(offsets.at(-1) + pitch);
      }
      rowHeights[row] = Math.max(rowHeights[row], offsets.at(-1) + 16);
      sideLanes.push({ ordered, offsets });
    }
    if (reflow) {
      for (let row = 1; row < rowCount; row++) {
        planUnderpasses(connectors, rows[row], row, states, readableWidthBudget, MARGIN_X);
      }
    }
    for (const connector of connectors) {
      if (connector.underpass) {
        requestPort(connector.upperId, 'bottom', connector, connector.underpass.x, connector.order);
        requestPort(connector.lowerId, 'bottom', connector, connector.underpass.x, connector.order);
      } else if (connector.kind === 'single') {
        const slot = slots.get(connector.lowerId);
        const destination = slot?.row ? slot.state.x - slot.inset : cx(connector.lowerId);
        requestPort(connector.upperId, 'bottom', connector, destination, connector.order);
        requestPort(connector.lowerId, 'top', connector, cx(connector.upperId), connector.order);
      } else if (connector.kind === 'frame') {
        requestPort(connector.lowerId, 'top', connector, connector.rect.x + connector.rect.width / 2, connector.order);
      } else if (connector.kind === 'loop') {
        const { from, to } = connector.transition;
        if (from === to) {
          requestPort(from, 'bottom', `${connector.order}:out`, Infinity, 0);
          requestPort(from, 'bottom', `${connector.order}:in`, Infinity, 1);
        } else {
          requestPort(from, 'bottom', `${connector.order}:out`, cx(to), connector.order);
          requestPort(to, 'bottom', `${connector.order}:in`, cx(from), connector.order);
        }
      } else {
        const { sources, targets } = connector.bracket;
        const dropCenter = targets.reduce((sum, id) => sum + cx(id), 0) / targets.length;
        const sourceCenter = sources.reduce((sum, id) => sum + cx(id), 0) / sources.length;
        for (const id of sources) requestPort(id, 'bottom', connector, dropCenter, connector.order);
        for (const id of targets) requestPort(id, 'top', connector, sourceCenter, connector.order);
      }
    }
    for (const arc of arcs) {
      const { transition } = arc;
      if (transition.from === transition.to) {
        requestPort(transition.from, 'top', `${arc.key}:out`, Infinity, 0);
        requestPort(transition.from, 'top', `${arc.key}:in`, Infinity, 1);
      } else {
        requestPort(transition.from, 'top', `${arc.key}:out`, cx(transition.to), 0);
        requestPort(transition.to, 'top', `${arc.key}:in`, cx(transition.from), 0);
      }
    }
    distributePorts(ports, arcs, portMode);
    placeFrameExits(connectors, ports, portOf);

    // Each gap assigns its horizontal runs to tracks, then the next row follows.
    const runs = connectors.map((connector) => {
      if (connector.kind === 'loop') {
        const { from, to } = connector.transition;
        const tops = [portOf(from, 'bottom', `${connector.order}:out`).x, portOf(to, 'bottom', `${connector.order}:in`).x];
        return { connector, tops, bottoms: [], lo: Math.min(...tops), hi: Math.max(...tops), straight: false };
      }
      if (connector.kind === 'bracket') {
        const { sources, targets } = connector.bracket;
        const tops = sources.map((id) => portOf(id, 'bottom', connector).x);
        const bottoms = targets.map((id) => portOf(id, 'top', connector).x);
        const xs = [...tops, ...bottoms];
        return { connector, tops, bottoms, lo: Math.min(...xs), hi: Math.max(...xs), straight: false };
      }
      const top = connector.kind === 'frame' ? connector.exitX : portOf(connector.upperId, 'bottom', connector).x;
      const pass = connector.underpass;
      if (pass) {
        pass.x = Math.max(pass.low, Math.min(pass.high, top));
        if (pass.x !== top && Math.abs(pass.x - top) < 16) pass.x = Math.max(pass.low, Math.min(pass.high, top + Math.sign(pass.x - top) * 16));
      }
      const slot = slots.get(connector.lowerId);
      const bottom = slot?.row ? slot.state.x - slot.inset : pass ? pass.x : portOf(connector.lowerId, 'top', connector).x;
      return { connector, tops: [top], bottoms: [bottom], lo: Math.min(top, bottom), hi: Math.max(top, bottom), straight: Math.abs(top - bottom) < 0.5 };
    });
    for (const connector of connectors.filter(c => c.underpass)) {
      const a = connector.underpass.x;
      const b = portOf(connector.lowerId, 'bottom', connector).x;
      const run = { connector: { transition: connector.transition, kind: 'underpass', gap: connector.gap + 1 },
        tops: [a, b], bottoms: [], lo: Math.min(a, b), hi: Math.max(a, b), straight: false };
      connector.underpass.run = run;
      runs.push(run);
    }
    const rowTop = [spineTop];
    const trackY = [];
    for (let row = 0; row < rowCount; row += 1) {
      for (const state of rows[row]) {
        const slot = slots.get(state.id);
        state.y = rowTop[row] + (slot?.y ?? 0);
        // Only branch cards need the extra side lanes. Grid offsets and
        // the enclosing frame were both packed with STATE_H.
        state.height = slot ? STATE_H : rowHeights[row];
        state.cy = state.y + state.height / 2;
      }
      // A separate branch can descend beside a terminal fan. Keep the full
      // frame clearance if a state or a horizontal track enters its columns.
      const besideFan = row === 1 && grid && rowCount === 3 && (() => {
        const left = grid.slots[0].state.x - grid.slots[0].x - framePad;
        const right = left + grid.width + 2 * framePad;
        const outside = (lo, hi) => hi + CLEARANCE <= left || lo - CLEARANCE >= right;
        return rows[2].every(state => outside(state.x, state.x + state.width))
          && runs.every(run => run.connector.gap < 1 || outside(run.lo, run.hi));
      })();
      const bottom = rowTop[row] + Math.max(rowHeights[row], row === 1 && grid && !besideFan ? grid.height : 0);
      // The compact option reserves frame padding only below the main
      // path. Lower tracks already reserve the measured caption heights.
      const inset = firstTrack + (shortRows && row > 0 ? 0 : frameClearance);
      const active = runs.filter(run => run.connector.gap === row);
      const count = assignTracks(active);
      if (clearanceRetry && count) {
        const heights = Array(count).fill(0);
        for (const { track, connector } of active) {
          if ((connector.kind === 'loop' || connector.kind === 'underpass' || (reflow && connector.kind === 'single')) && hasLabel(connector.transition)) {
            heights[track] = Math.max(heights[track], labelBox(connector.transition).height);
          }
        }
        const y = [bottom + Math.max(inset, heights[0] / 2 + CLEARANCE)];
        for (let i = 1; i < count; i += 1) {
          y.push(y[i - 1] + Math.max(TRACK_STEP, (heights[i - 1] + heights[i]) / 2 + 4,
            Math.max(heights[i - 1], heights[i]) / 2 + CLEARANCE));
        }
        trackY[row] = track => y[track];
        if (row + 1 < rowCount) rowTop.push(y.at(-1) + Math.max(drop, heights.at(-1) / 2 + CLEARANCE));
        continue;
      }
      trackY[row] = (track) => bottom + inset + track * TRACK_STEP;
      if (row + 1 < rowCount) rowTop.push((count ? trackY[row](count - 1) : bottom + inset) + drop);
    }
    if (grid) {
      const first = grid.slots[0].state;
      frames.push({ x: first.x - grid.slots[0].x - framePad, y: first.y - framePad,
        width: grid.width + 2 * framePad, height: grid.height + 2 * framePad, direction: grid.direction });
    }
    const rowBottom = (row) => rowTop[row] + rowHeights[row];

    // Routes, keyed by transition.
    const routes = new Map();
    const junctions = [];
    for (const [index, transition] of spineEdges) {
      const from = states.get(mainPath[index]);
      const to = states.get(mainPath[index + 1]);
      routes.set(transition, { points: [[from.x + from.width, from.cy], [to.x, to.cy]], segment: 0, labelMode: 'above' });
    }
    for (const arc of arcs) {
      const { transition } = arc;
      const out = portOf(transition.from, 'top', `${arc.key}:out`).x;
      const inn = portOf(transition.to, 'top', `${arc.key}:in`).x;
      const y = spineTop - arc.rise;
      routes.set(transition, {
        points: [[out, spineTop], [out, y], [inn, y], [inn, spineTop]],
        segment: 1,
        labelMode: topSelfLoops?.has(transition) ? 'above' : 'on',
        alignLoopLabel: loopLanes && topSelfLoops.has(transition),
      });
    }
    for (const run of runs) {
      const { connector } = run;
      if (connector.kind === 'underpass') continue;
      const { gap } = connector;
      const y = trackY[gap](run.track ?? 0);
      const upper = rowBottom(gap);
      const lower = rowTop[gap + 1];
      if (connector.kind === 'loop') {
        const [a, b] = run.tops;
        routes.set(connector.transition, { points: [[a, upper], [a, y], [b, y], [b, upper]], segment: 1, labelMode: 'on' });
        continue;
      }
      if (connector.kind === 'single' || connector.kind === 'frame') {
        const [top] = run.tops;
        const [bottom] = run.bottoms;
        const start = connector.kind === 'frame' ? connector.rect.y + connector.rect.height : upper;
        const down = run.straight ? [[top, start], [top, lower]] : [[top, start], [top, y], [bottom, y], [bottom, lower]];
        const slot = slots.get(connector.lowerId);
        if (slot?.row) {
          down.pop();
          down.push([bottom, slot.state.cy], [slot.state.x, slot.state.cy]);
          routes.set(connector.transition, { points: down, segment: down.length - 3, labelMode: 'beside' });
        } else if (connector.underpass) {
          const last = connector.underpass.run;
          const [, endX] = last.tops;
          const railY = trackY[gap + 1](last.track);
          down.pop();
          down.push([bottom, railY], [endX, railY], [endX, rowBottom(gap + 1)]);
          const points = connector.down ? down : [...down].reverse();
          routes.set(connector.transition, { points, segment: connector.down ? points.length - 3 : 1, labelMode: 'on' });
        } else if (connector.kind === 'single') {
          const points = connector.down ? down : [...down].reverse();
          routes.set(connector.transition, { points, segment: connector.down ? points.length - 2 : 0, labelMode: 'beside' });
        } else {
          connector.bracket.transitions.filter((transition) => transition.to === connector.lowerId)
            .forEach((transition, index) => routes.set(transition, {
              points: down, segment: down.length - 2, labelMode: index ? 'none' : 'beside', bracket: connector.bracket,
              sourceFrame: connector.rect,
            }));
        }
        continue;
      }
      const { bracket } = connector;
      const labelled = new Set();
      const junctionMembers = new Map([...run.tops, ...run.bottoms]
        .filter(x => x > run.lo + 0.5 && x < run.hi - 0.5).map(x => [x, new Set()]));
      for (const transition of bracket.transitions) {
        const tick = portOf(transition.from, 'bottom', connector).x;
        const dropX = portOf(transition.to, 'top', connector).x;
        junctionMembers.get(tick)?.add(transition);
        junctionMembers.get(dropX)?.add(transition);
        const points = Math.abs(tick - dropX) < 0.5
          ? [[tick, upper], [tick, lower]]
          : [[tick, upper], [tick, y], [dropX, y], [dropX, lower]];
        const owner = !labelled.has(transition.to);
        labelled.add(transition.to);
        routes.set(transition, { points, segment: points.length - 2, labelMode: owner ? 'beside' : 'none', bracket });
      }
      for (const [x, members] of junctionMembers) junctions.push([x, y, bracket, members]);
    }
    // Parallel transitions between two neighbours spread symmetrically around
    // the shared edge, left-to-right ones first; a reciprocal pair lands at ±10.
    for (const { ordered, offsets } of sideLanes) {
      ordered.forEach((transition, index) => {
        const from = states.get(transition.from);
        const to = states.get(transition.to);
        const y = from.cy + offsets[index] - offsets.at(-1) / 2;
        const points = from.x < to.x ? [[from.x + from.width, y], [to.x, y]] : [[from.x, y], [to.x + to.width, y]];
        // With three or more parallels the inner strokes leave no lane for a
        // floating label, so their labels ride on the line like arc labels.
        routes.set(transition, { points, segment: 0, labelMode: ordered.length > 2 ? 'on' : 'above' });
      });
    }

    const stateRight = Math.max(...[...states.values()].map((state) => state.x + state.width));
    const placed = placeLabelsWithOutsideReturn(routes, frames, stateRight + rightPad, avoidMarkers);
    const boxes = [...states.values(), ...placed.placedLabels.values()];
    const contentBottom = Math.max(
      ...boxes.map((box) => box.y + box.height),
      ...(grid ? frames.map(frame => frame.y + frame.height) : []),
      ...[...routes.values()].flatMap((route) => route.points.map((point) => point[1])),
    );
    const contentRight = Math.max(...boxes.map((box) => box.x + box.width));
    return { routes, junctions, frames, contentBottom, contentRight, ...placed };
  }

  // A return from the last row to the initial state can avoid crossing the
  // branches by using the outside margin. Keep ordinary returns in their gap.
  function placeLabelsWithOutsideReturn(routes, frames, contentRight, avoidMarkers) {
    const place = () => placeLabels({ routes, contentRight, avoidMarkers });
    if (rowCount < 2) return place();
    const initial = states.get(mainPath[0]);
    const returns = ofKind('between').filter(({ from, to }) => to === initial.id && depthOf(from) === rowCount - 1);
    if (returns.length !== 1) return place();
    const [transition] = returns;
    const original = routes.get(transition);
    if (!original || original.points.length < 4) return place();

    const obstacles = [...new Set([...routes.values()].filter((route) => route !== original).map(({ points }) => points))].map(polylineSegments);
    const originalSegments = polylineSegments(original.points);
    const crossed = obstacles.filter((route) => originalSegments.some((a) =>
      route.some((b) => properSegmentIntersection(a.start, a.end, b.start, b.end))));
    if (crossed.length < 3) return place();

    const from = states.get(transition.from);
    const routeBoxes = obstacles.flat().map(({ start, end }) => ({
      x: Math.min(start[0], end[0]), y: Math.min(start[1], end[1]),
      width: Math.abs(start[0] - end[0]), height: Math.abs(start[1] - end[1]),
    }));
    const lowest = Math.max(from.y + from.height, ...routeBoxes.map((box) => box.y + box.height));
    const bottom = lowest + 28;
    const rail = 18;
    if (hasLabel(transition) && from.cx - rail < labelBox(transition).width + 2 * CORNER) return place();
    // Enter below the UML initial marker; the left rail is outside its dot.
    const entry = initial.cy + 18;
    const points = [[from.cx, from.y + from.height], [from.cx, bottom], [rail, bottom], [rail, entry], [initial.x, entry]];
    const otherStates = [...states.values()].filter((state) => state !== from && state !== initial);
    const obstaclesOutside = [...otherStates, ...frames, ...routeBoxes];
    if (polylineSegments(points).some((segment) => obstaclesOutside.some((box) => segmentRectClearance(segment, box) < CLEARANCE))) return place();

    routes.set(transition, { points, segment: 1, labelMode: 'on' });
    const placed = place();
    if (!placed.unplacedLabels.length) return placed;
    routes.set(transition, original);
    return place();
  }

  // A composite exit leaves the frame directly above its target when possible,
  // clear of the inner phases' own connectors and of sibling exits.
  function placeFrameExits(connectors, ports, portOf) {
    const frameConnectors = connectors.filter((connector) => connector.kind === 'frame');
    for (const connector of frameConnectors) {
      const { rect, bracket } = connector;
      const inner = mainPath.slice(bracket.frame.lo, bracket.frame.hi + 1)
        .flatMap((id) => [...(ports.get(`${id}|bottom`)?.values() || [])].map((port) => port.x));
      const taken = [...inner, ...frameConnectors.filter((other) => other.rect === rect && other.exitX !== undefined).map((other) => other.exitX)];
      const target = portOf(connector.lowerId, 'top', connector);
      const low = rect.x + 16;
      const high = rect.x + rect.width - 16;
      const wanted = Math.min(high, Math.max(low, target.x));
      const free = (x) => x >= low && x <= high && taken.every((other) => Math.abs(other - x) >= 14);
      let exitX = wanted;
      for (let step = 0; step <= 40 && !free(exitX); step += 1) {
        exitX = [wanted + step * 7, wanted - step * 7].find(free) ?? exitX;
      }
      connector.exitX = exitX;
      // Snap the target's port to the exit when that keeps its spacing.
      const delta = Math.abs(exitX - target.x);
      if (delta >= 0.5 && delta < 24) {
        const state = states.get(connector.lowerId);
        const others = [...ports.get(`${connector.lowerId}|top`).values()].filter((port) => port !== target);
        if (exitX >= state.x + 12 && exitX <= state.x + state.width - 12 && others.every((port) => Math.abs(port.x - exitX) >= 12)) {
          target.x = exitX;
        } else if (delta < 16) {
          connector.exitX = [target.x, exitX + Math.sign(exitX - target.x || 1) * (16 - delta)].find(free) ?? exitX;
        }
      }
      // The exit now has a real x, which can be on the other side of
      // a single transition from the same group. Match the existing
      // receiving ports to that order without changing their spacing.
      if (reflow) {
        const group = [...ports.get(`${connector.lowerId}|top`).values()];
        const source = ({ key }) => key === connector ? connector.exitX : portOf(key.upperId, 'bottom', key).x;
        const xs = group.map(port => port.x).sort((a, b) => a - b);
        group.sort((a, b) => source(a) - source(b)).forEach((port, i) => { port.x = xs[i]; });
      }
    }
  }

  // Each lower row starts every state under the states it connects to in the
  // row above; overlapping blocks merge and centre on their combined ideal.
  function placeRow(row, rowGap, blocked) {
    const members = rows[row].filter(state => !slots.has(state.id));
    if (grid && row === 1) {
      // Lay out the frame as one block alongside its neighbours.
      const first = grid.slots[0].state;
      members.push({ id: first.id, width: grid.width });
    }
    const ideal = new Map();
    for (const state of members) {
      const xs = transitions.flatMap((transition) => {
        const other = transition.to === state.id ? transition.from : transition.from === state.id ? transition.to : null;
        return other && depthOf(other) === row - 1 ? [states.get(other).cx] : [];
      });
      if (xs.length) ideal.set(state.id, xs.reduce((sum, x) => sum + x, 0) / xs.length);
    }
    if (row === 1) {
      for (const bracket of brackets.values()) {
        const center = bracket.sources.reduce((sum, id) => sum + states.get(id).cx, 0) / bracket.sources.length;
        bracket.targets.forEach((id) => ideal.set(id, center));
      }
    }
    const fallback = Math.max(...mainPath.map((id) => states.get(id).cx)) + 1;
    const blocks = [];
    const grouped = new Set();
    for (const state of members) {
      if (grouped.has(state.id)) continue;
      const bracket = row === 1 ? bracketTargets.get(state.id) : null;
      const list = bracket ? bracket.targets.map((id) => states.get(id)) : [state];
      list.forEach((member) => grouped.add(member.id));
      blocks.push({ members: list, ideal: ideal.get(state.id) ?? fallback, weight: ideal.has(state.id) ? list.length : 0.05, order: members.indexOf(state) });
    }
    blocks.sort((a, b) => a.ideal - b.ideal || a.order - b.order);
    if (reflow) {
      const free = readableWidthBudget - 2 * MARGIN_X - members.reduce((sum, state) => sum + state.width, 0);
      // Keep two port widths open on crowded rows. Sparse rows with long
      // captions benefit from room between whole states.
      const cap = packed ? 20 : members.length > 5 ? PORT_STEP * 2 : STATE_MIN_W;
      rowGap = Math.max(20, Math.min(cap, Math.floor(free / (members.length + 3))));
    }
    // Neighbours joined by a labelled transition keep room for its label.
    const gapBetween = (left, right) => reflow ? rowGap : Math.max(rowGap, ...transitions
      .filter((transition) => hasLabel(transition) && ((transition.from === left.id && transition.to === right.id)
        || (transition.from === right.id && transition.to === left.id)))
      .map((transition) => labelBox(transition).width + 32));

    // Lay a cluster of blocks side by side and return each block's centre offset.
    const arrange = (list) => {
      const offsets = [];
      let x = 0;
      let previous = null;
      for (const block of list) {
        const start = x;
        for (const member of block.members) {
          if (previous) x += gapBetween(previous, member);
          member.offset = x;
          x += member.width;
          previous = member;
        }
        offsets.push((start + x) / 2);
      }
      return { width: x, offsets: offsets.map((offset) => offset - x / 2) };
    };
    // A cluster's centre is the weighted mean of (ideal - offset) over its
    // blocks, which minimises their squared drift.
    const centre = (list) => {
      const { width, offsets } = arrange(list);
      const weight = list.reduce((sum, block) => sum + block.weight, 0);
      return { width, x: list.reduce((sum, block, index) => sum + block.weight * (block.ideal - offsets[index]), 0) / weight };
    };
    if (reflow) {
      const { width } = arrange(blocks);
      const ordered = blocks.flatMap(block => block.members);
      const targets = blocks.flatMap(block => block.members.map(member => block.ideal - member.offset - member.width / 2));
      const positions = fitPorts(targets, 0, MARGIN_X, readableWidthBudget - MARGIN_X - width);
      // A third parallel arrow cannot use either outside vertical for
      // its label. Leave a horizontal run long enough for the middle text.
      const parallel = new Map();
      for (const edge of ofKind('between')) {
        if (bracketOf.has(edge)) continue;
        const [upper, lower] = depthOf(edge.from) < depthOf(edge.to) ? [edge.from, edge.to] : [edge.to, edge.from];
        if (depthOf(lower) !== row) continue;
        const key = JSON.stringify([upper, lower]);
        if (!parallel.has(key)) parallel.set(key, { upper, lower, edges: [] });
        parallel.get(key).edges.push(edge);
      }
      for (const { upper, lower, edges } of parallel.values()) {
        const pair = edges.length === 2 && blocked && edges.some(edge => blocked.has(edge));
        if (!pair && edges.length < 3) continue;
        const span = Math.max(...edges.map(t => labelBox(t).width))
          + (pair ? 2 * PORT_STEP : 2 * CORNER + PORT_STEP * (edges.length + 1));
        const member = states.get(lower);
        const index = ordered.indexOf(member);
        const center = states.get(upper).cx - member.offset - member.width / 2;
        const high = readableWidthBudget - MARGIN_X - width;
        const moreRoomOnRight = center - MARGIN_X < span && high - center > center - MARGIN_X;
        const shiftRight = (pair && positions[index] >= center) || ((packed || pair) && moreRoomOnRight);
        if (shiftRight) {
          const right = Math.min(center + span, high);
          for (let i = index; i < positions.length; i++) positions[i] = Math.max(positions[i], right);
        } else {
          const left = Math.max(center - span, MARGIN_X);
          for (let i = 0; i <= index; i++) positions[i] = Math.min(positions[i], left);
        }
      }
      ordered.forEach((member, i) => {
        member.x = positions[i] + member.offset;
        member.cx = member.x + member.width / 2;
      });
      return;
    }
    const clusters = [];
    for (const block of blocks) {
      clusters.push([block]);
      while (clusters.length > 1) {
        const last = clusters.at(-1);
        const previous = clusters.at(-2);
        const a = centre(previous);
        const b = centre(last);
        if (a.x + a.width / 2 + gapBetween(previous.at(-1).members.at(-1), last[0].members[0]) <= b.x - b.width / 2) break;
        clusters.splice(-2, 2, [...previous, ...last]);
      }
    }
    for (const cluster of clusters) {
      const { x, width } = centre(cluster);
      arrange(cluster);
      for (const block of cluster) {
        for (const member of block.members) {
          member.x = x - width / 2 + member.offset;
          member.cx = member.x + member.width / 2;
        }
      }
    }
    if (grid && row === 1) {
      for (const slot of grid.slots) {
        slot.state.x = members.at(-1).x + slot.x;
        slot.state.cx = slot.state.x + slot.state.width / 2;
      }
    }
  }

  // Arcs nest by span: a shorter arc stays lower; overlapping spans never share a level.
  function assignArcHeights(clearanceRetry, topSelfLoops, loopLanes) {
    const arcs = ofKind('arc').map((transition, index) => {
      const a = spineIndex.get(transition.from);
      const b = spineIndex.get(transition.to);
      return { transition, key: `arc${transitions.indexOf(transition)}`, lo: Math.min(a, b), hi: Math.max(a, b), index };
    });
    const isLoop = ({ lo, hi }) => lo === hi;
    const isRaised = arc => isLoop(arc) && Boolean(topSelfLoops?.has(arc.transition));
    const span = arc => arc.hi - arc.lo;
    const encloses = (outer, inner) => outer.lo < inner.lo && inner.hi < outer.hi;
    // Keep each raised loop above short incident arcs and below the shortest enclosing arc.
    if (loopLanes) {
      for (const arc of arcs) {
        arc.rank = isRaised(arc)
          ? Math.min(mainPath.length, ...arcs.filter(other => encloses(other, arc)).map(other => span(other) - 0.5))
          : span(arc);
      }
    }
    const sorted = [...arcs].sort((left, right) =>
      (loopLanes ? left.rank - right.rank : Number(isRaised(left)) - Number(isRaised(right)))
      || span(left) - span(right) || left.lo - right.lo || left.index - right.index);
    for (const arc of sorted) {
      const blocking = sorted.filter((other) => other.rise !== undefined
        && ((loopLanes && isRaised(other) && encloses(arc, other))
          || (isRaised(arc) && other.lo <= arc.lo && arc.lo <= other.hi)
          || (other.lo < arc.hi && arc.lo < other.hi) || (isLoop(other) && !isRaised(other) && arc.lo < other.lo && other.lo < arc.hi)
          || (other.lo === arc.lo && other.hi === arc.hi)
          || (clearanceRetry && ((other.lo === other.hi && !isRaised(other) && arc.lo <= other.lo && other.lo <= arc.hi)
            || ((other.hi === arc.lo || arc.hi === other.lo) && hasLabel(other.transition) && hasLabel(arc.transition))))));
      arc.labelHeight = hasLabel(arc.transition) ? labelBox(arc.transition).height : 0;
      // Ports can slide towards one another. Reserve vertical room
      // when even an adjacent return might need its caption outside.
      const from = states.get(arc.transition.from), to = states.get(arc.transition.to);
      const minimum = Math.abs(from.cx - to.cx) - (from.width + to.width) / 2 + 2 * PORT_PAD;
      arc.short = arc.labelHeight > 0 && !isRaised(arc) && minimum < inlineReturnSpan(labelBox(arc.transition));
      arc.rise = Math.max(ARC_BASE, reflow ? arc.labelHeight / 2 + CORNER : 0, ...blocking.map((other) => {
        const routeGap = reflow ? 7 : CLEARANCE;
        const centeredClearance = (other.labelHeight + arc.labelHeight) / 2 + routeGap;
        // A raised loop reserves its entire mask above the lower rail.
        const aboveClearance = loopLanes && isRaised(other) ? LABEL_GAP + other.labelHeight + arc.labelHeight / 2 + CORNER : 0;
        const outside = other.short ? LABEL_GAP + other.labelHeight + Math.max(7, arc.labelHeight / 2 + routeGap) : 0;
        return other.rise + Math.max(ARC_STEP, centeredClearance, aboveClearance, outside);
      }));
    }
    return arcs;
  }

  // Port order on one side avoids crossings: connections toward the left use
  // the left part of the side, connections toward the right the right part.
  // Nested arcs put the outer (higher) arc's port furthest out and spread evenly;
  // every other port moves toward its partner so connectors can drop straight.
  function distributePorts(ports, arcs, mode) {
    const arcRise = new Map(arcs.flatMap((arc) => [[`${arc.key}:out`, arc.rise], [`${arc.key}:in`, arc.rise]]));
    // Lower-row tops follow the upper ports they connect to, so place them last.
    const lowerTop = ([slot]) => slot.endsWith('|top') && !onSpine(slot.split('|')[0]);
    const slots = [...ports].sort((a, b) => lowerTop(a) - lowerTop(b));
    for (const [slot, entries] of slots) {
      const id = slot.split('|')[0];
      const state = states.get(id);
      const list = [...entries.values()];
      if (lowerTop([slot])) {
        for (const port of list) {
          const upper = port.key?.kind === 'single' ? ports.get(`${port.key.upperId}|bottom`)?.get(port.key) : null;
          if (upper) port.otherX = upper.x;
        }
      }
      list.sort((left, right) => {
        const leftDirection = Math.sign(left.otherX - state.cx);
        const rightDirection = Math.sign(right.otherX - state.cx);
        if (leftDirection !== rightDirection) return leftDirection - rightDirection;
        // A shorter bottom loop must sit inside a longer one on the
        // same side. A through port sits between the two groups of loops.
        if (reflow && !onSpine(id) && slot.endsWith('|bottom')) {
          const inner = entry => entry.key?.upperId === id;
          if (inner(left) !== inner(right)) return inner(left) ? -leftDirection : leftDirection;
          if (!inner(left)) return right.otherX - left.otherX || left.order - right.order;
        }
        const leftRise = arcRise.get(left.key);
        const rightRise = arcRise.get(right.key);
        if (leftRise !== undefined && rightRise !== undefined && leftRise !== rightRise) {
          // An outer arc's riser must stay outside every inner span it rises past.
          return leftDirection < 0 ? leftRise - rightRise : rightRise - leftRise;
        }
        return left.otherX - right.otherX || left.order - right.order;
      });
      const usable = state.width - PORT_PAD * 2;
      const step = list.length > 1 ? Math.min(PORT_STEP, usable / (list.length - 1)) : 0;
      const xs = mode === 'even' || (onSpine(id) && slot.endsWith('|top'))
        ? list.map((_, index) => state.cx - (step * (list.length - 1)) / 2 + index * step)
        : fitPorts(list.map((port) => port.otherX), step, state.x + PORT_PAD, state.x + state.width - PORT_PAD);
      list.forEach((port, index) => { port.x = Math.round(xs[index] * 10) / 10; });
    }
    snapPorts(ports, mode);
  }

  // Ordered ports as close to their wanted x as the step and side allow: a pool
  // of adjacent violators (isotonic regression on wanted - index * step).
  function fitPorts(wanted, step, low, high) {
    const n = wanted.length;
    const top = high - step * (n - 1);
    const clamp = (x) => Math.min(Math.max(x, low), Math.max(low, top));
    const pools = [];
    wanted.forEach((x, index) => {
      pools.push({ sum: (Number.isFinite(x) ? x : x > 0 ? high : low) - index * step, count: 1 });
      while (pools.length > 1 && pools.at(-2).sum / pools.at(-2).count > pools.at(-1).sum / pools.at(-1).count) {
        const last = pools.pop();
        pools.at(-1).sum += last.sum;
        pools.at(-1).count += last.count;
      }
    });
    return pools.flatMap((pool) => Array(pool.count).fill(clamp(pool.sum / pool.count))).map((x, index) => x + index * step);
  }

  // A nearly vertical connector becomes exactly vertical when a port can move
  // without crowding its neighbours; otherwise its jog widens to a readable run.
  function snapPorts(ports, mode) {
    const fits = (id, side, moving, x) => {
      const state = states.get(id);
      return x >= state.x + PORT_PAD - 8 && x <= state.x + state.width - PORT_PAD + 8
        && [...ports.get(`${id}|${side}`).values()].every((other) => other === moving || Math.abs(other.x - x) >= 12);
    };
    for (const [slot, entries] of ports) {
      if (!slot.endsWith('|top')) {
        for (const { key, x } of entries.values()) {
          if (!key.underpass || slot !== `${key.upperId}|bottom`) continue;
          const lane = key.underpass;
          const vertical = Math.max(lane.low, Math.min(lane.high, x));
          const port = entries.get(key);
          if (fits(key.upperId, 'bottom', port, vertical)) port.x = vertical;
        }
        continue;
      }
      const lowerId = slot.split('|')[0];
      if (onSpine(lowerId)) continue;
      // Validate the final group, since neighboring ports may move together.
      const group = [...entries.values()].sort((a, b) => a.x - b.x);
      const state = states.get(lowerId);
      const targets = group.map((port) => port.key?.kind === 'single'
        ? ports.get(`${port.key.upperId}|bottom`)?.get(port.key)?.x : undefined);
      // Move a complete bundle within the overlap of both cards before
      // introducing bends. Keep the upper ports clear of unrelated exits.
      if (group.length > 1 && targets.every(Number.isFinite) && group.every(p => p.key.upperId === group[0].key.upperId)) {
        const upperId = group[0].key.upperId;
        const shift = Math.max(state.x + PORT_PAD - targets[0],
          Math.min(0, state.x + state.width - PORT_PAD - targets.at(-1)));
        const upperPorts = ports.get(`${upperId}|bottom`);
        const upper = states.get(upperId);
        if (shift && targets.every((x, i) => x + shift >= upper.x + PORT_PAD && x + shift <= upper.x + upper.width - PORT_PAD
            && x + shift >= state.x + PORT_PAD && x + shift <= state.x + state.width - PORT_PAD
            && [...upperPorts.keys()].every(key => group.some(p => p.key === key) || Math.abs(upperPorts.get(key).x - x - shift) >= 12)
            && (!i || x - targets[i - 1] >= 12))) {
          group.forEach((port, i) => { port.x = upperPorts.get(port.key).x = targets[i] + shift; });
          continue;
        }
      }
      if (targets.every((x, index) => Number.isFinite(x)
        && x >= state.x + PORT_PAD - 8 && x <= state.x + state.width - PORT_PAD + 8
        && (index === 0 || x - targets[index - 1] >= 12))) {
        group.forEach((port, index) => { port.x = targets[index]; });
        continue;
      }
      for (const port of entries.values()) {
        const connector = port.key;
        if (connector?.kind === 'single') {
          const upperPort = ports.get(`${connector.upperId}|bottom`).get(connector);
          const delta = Math.abs(upperPort.x - port.x);
          if (delta < 0.5 || (delta >= 16 && mode === 'even')) continue;
          if (fits(lowerId, 'top', port, upperPort.x)) port.x = upperPort.x;
          else if (delta >= 16) continue;
          else if (fits(connector.upperId, 'bottom', upperPort, port.x)) upperPort.x = port.x;
          else {
            const away = Math.sign(port.x - upperPort.x) || 1;
            const pushed = [upperPort.x + away * 16, upperPort.x - away * 16].find((x) => fits(lowerId, 'top', port, x));
            if (pushed !== undefined) port.x = pushed;
          }
        } else if (connector?.kind === 'bracket') {
          // A drop next to a tick would leave a micro run on the shared bus.
          const ticks = connector.bracket.sources.map((id) => ports.get(`${id}|bottom`).get(connector).x);
          const near = ticks.find((x) => Math.abs(x - port.x) >= 0.5 && Math.abs(x - port.x) < 16);
          if (near !== undefined && fits(lowerId, 'top', port, near)) port.x = near;
        }
      }
    }
  }

  // Greedy interval tracks for one gap, trying several orderings and keeping
  // the one with the fewest crossings.
  function assignTracks(runs) {
    const needs = runs.filter((run) => !run.straight);
    if (!needs.length) return 0;
    const mean = (xs) => xs.reduce((sum, x) => sum + x, 0) / xs.length;
    const direction = (run) => (run.bottoms.length ? Math.sign(mean(run.bottoms) - mean(run.tops)) : 0);
    const start = (run) => mean(run.tops);
    const byStart = (a, b) => (direction(a) >= 0 ? start(b) - start(a) : start(a) - start(b));
    const loopsFirst = (a, b) => (a.bottoms.length ? 1 : 0) - (b.bottoms.length ? 1 : 0);
    const orderings = [
      [...needs].sort((a, b) => (direction(b) - direction(a)) || byStart(a, b)),
      [...needs].sort((a, b) => (direction(a) - direction(b)) || byStart(a, b)),
      [...needs].sort((a, b) => (a.hi - a.lo) - (b.hi - b.lo)),
      [...needs].sort((a, b) => loopsFirst(a, b) || (a.hi - a.lo) - (b.hi - b.lo)),
      [...needs].sort((a, b) => -loopsFirst(a, b) || (a.hi - a.lo) - (b.hi - b.lo)),
    ];
    let best = null;
    for (const ordering of orderings) {
      const tracks = [];
      const assignment = new Map();
      for (const run of ordering) {
        let track = 0;
        const overlaps = other => other.lo - 10 < run.hi && run.lo < other.hi + 10;
        // Backfilling a track above an overlapping peer can cross both
        // of its risers. Preserve the chosen order when reflowing.
        if (reflow) {
          for (const [peer, earlier] of assignment) if (overlaps(peer)) track = Math.max(track, earlier + 1);
        } else {
          while (tracks[track]?.some(overlaps)) track += 1;
        }
        (tracks[track] ||= []).push(run);
        assignment.set(run, track);
      }
      const crossings = countCrossings(runs, assignment);
      if (!best || crossings < best.crossings || (crossings === best.crossings && tracks.length < best.count)) {
        best = { assignment, crossings, count: tracks.length };
      }
    }
    for (const run of needs) run.track = best.assignment.get(run);
    return best.count;
  }

  function countCrossings(runs, assignment) {
    // Verticals run from the upper row (y 0) to a track, then on to the lower row (y 1000).
    const pieces = runs.map((run) => {
      const track = assignment.get(run);
      if (track === undefined) return { verticals: [[run.tops[0], 0, 1000]], horizontals: [] };
      const y = 10 + track;
      return {
        verticals: [...run.tops.map((x) => [x, 0, y]), ...run.bottoms.map((x) => [x, y, 1000])],
        horizontals: [[y, run.lo, run.hi]],
      };
    });
    let count = 0;
    for (let left = 0; left < pieces.length; left += 1) {
      for (let right = 0; right < pieces.length; right += 1) {
        if (left === right) continue;
        for (const [x, y1, y2] of pieces[left].verticals) {
          for (const [y, x1, x2] of pieces[right].horizontals) {
            if (x > x1 + 0.5 && x < x2 - 0.5 && y > y1 && y < y2) count += 1;
          }
        }
      }
    }
    return count;
  }

  // Labels sit beside the segment that enters the target (or leaves the lower
  // row), above main-path arrows, and on arc and lower-loop runs. Every
  // candidate keeps clear of other routes, states and labels.
  function placeLabels({ routes, contentRight, avoidMarkers = compactSpine }) {
    const placedLabels = new Map();
    const unplacedLabels = [];
    const horizontalOnly = new Set();
    const arrowheads = avoidMarkers ? new Map([...routes].map(([edge, route]) =>
      [edge, drawnTransition(edge, route.points).marker])) : null;
    const markers = arrowheads && [...arrowheads.values()];
    const segmentsOf = transition => polylineSegments(routes.get(transition)?.points || []);
    const siblings = (transition) => {
      const bracket = routes.get(transition)?.bracket;
      return bracket ? bracket.transitions.filter((other) => other.to === transition.to) : [transition];
    };
    const others = (transition) => transitions.filter((other) => !siblings(transition).includes(other));
    for (const transition of transitions) {
      const route = routes.get(transition);
      if (!route || route.labelMode === 'none' || !hasLabel(transition)) continue;
      const { width, height } = labelBox(transition);
      const [start, end] = [route.points[route.segment], route.points[route.segment + 1]];
      const candidates = [];
      // A route may be shared with a rejected bypass candidate. Keep the
      // plate's permission to cover its own stroke local to this placement.
      const at = (cx, cy, onRoute = route.labelMode === 'on') =>
        ({ x: cx - width / 2, y: cy - height / 2, width, height, cx, cy, onRoute });
      if (route.labelMode === 'above') {
        const mid = (start[0] + end[0]) / 2;
        candidates.push(at(mid, start[1] - LABEL_GAP - height / 2), at(mid, start[1] + LABEL_GAP + height / 2));
        if (route.alignLoopLabel) {
          // Align the mask with either end of the rail to clear taller risers.
          const shift = Math.max(0, (width - Math.abs(end[0] - start[0])) / 2);
          if (shift) for (const x of [mid - shift, mid + shift]) candidates.push(at(x, start[1] - LABEL_GAP - height / 2));
        }
        // A short spine gap can put the label beside the wide end of the
        // arrowhead. In the compact layout, also try beyond the marker.
        const marker = arrowheads?.get(transition);
        if (marker) {
          const top = marker.bounds.y;
          const bottom = top + marker.bounds.height;
          if (top <= start[1] - LABEL_GAP) candidates.push(at(mid, top - 1 - height / 2));
          if (bottom >= start[1] + LABEL_GAP) candidates.push(at(mid, bottom + 1 + height / 2));
        }
      } else if (route.labelMode === 'on') {
        for (const fraction of [0.5, 0.35, 0.65, 0.2, 0.8]) {
          candidates.push(at(start[0] + (end[0] - start[0]) * fraction, start[1]));
        }
      } else {
        const verticals = route.points.slice(1).map((point, index) => [route.points[index], point])
          .filter(([a, b]) => Math.abs(a[0] - b[0]) < 0.5);
        const preferred = [[start, end], ...verticals.filter(([a]) => a !== start)];
        const rowState = states.get(depthOf(transition.to) < depthOf(transition.from) ? transition.from : transition.to);
        for (const [a, b] of preferred) {
          const x = a[0];
          const mid = (a[1] + b[1]) / 2;
          const sides = x <= rowState.cx ? [-1, 1] : [1, -1];
          for (const side of sides) {
            const shifts = reflow ? [0, -10, 10, -22, 22, -36, 36, -52, 52, -68, 68] : [0, -10, 10];
            for (const shift of shifts) {
              if (reflow && Math.abs(shift) > Math.abs(b[1] - a[1]) / 2 - LABEL_GAP) continue;
              const rect = at(x + side * (LABEL_GAP + width / 2), mid + shift);
              rect.side = side;
              candidates.push(rect);
            }
          }
        }
        const horizontal = route.points.slice(1).map((point, index) => [route.points[index], point])
          .find(([a, b]) => Math.abs(a[1] - b[1]) < 0.5 && Math.abs(a[0] - b[0]) > width + 8);
        if (horizontal && reflow && !route.bracket && Math.abs(horizontal[0][0] - horizontal[1][0]) > width + 2 * CORNER) {
          for (const fraction of [0.5, 0.35, 0.65, 0.2, 0.8]) {
            const cx = horizontal[0][0] + (horizontal[1][0] - horizontal[0][0]) * fraction;
            if (Math.min(...horizontal.map(p => Math.abs(p[0] - cx))) < width / 2 + CORNER) continue;
            candidates.push(at(cx, horizontal[0][1], true));
          }
        }
      }
      const otherSegments = others(transition).flatMap(segmentsOf);
      const ownSegments = siblings(transition).flatMap(segmentsOf);
      const inX = rect => rect.x >= 8 && rect.x + rect.width <= contentRight + MARGIN_X - 8;
      const clear = rect => rect.y >= 4
        && [...states.values()].every((state) => !rectsOverlap(rect, state, 4))
        && [...placedLabels.values()].every((other) => !rectsOverlap(rect, other, 4))
        && !markers?.some(marker => maskCoversArrowhead(rect, marker))
        && otherSegments.every((segment) => (segmentRectClearance(segment, rect) ?? Infinity) >= (reflow ? 7 : CLEARANCE))
        && (rect.onRoute || ownSegments.every((segment) => (segmentRectClearance(segment, rect) ?? Infinity) >= LABEL_GAP - 1));
      const chosen = candidates.find(rect => inX(rect) && clear(rect));
      const clearLoopLabel = !chosen && route.alignLoopLabel ? candidates.find(clear) : undefined;
      if (chosen) placedLabels.set(transition, chosen);
      else {
        unplacedLabels.push(transition);
        if (clearLoopLabel) horizontalOnly.add(transition);
        placedLabels.set(transition, clearLoopLabel || candidates[0]);
      }
    }
    return { placedLabels, unplacedLabels, horizontalOnly };
  }

  // ---------------------------------------------------------------- validate

  function structureProblem(code, message, subject, supportedFixes, evidence = {}) {
    return { code, severity: 'error', message, subject: { diagramType: 'lifecycle', ...subject }, evidence, supportedFixes };
  }

  function validateStructure() {
    const authoredStates = asArray(lifecycle.states);
    const diagnostics = [];
    const problems = [];
    const add = (...args) => {
      const diagnostic = structureProblem(...args);
      diagnostics.push(diagnostic);
      problems.push(diagnostic.message);
    };
    if (states.size !== authoredStates.length) {
      for (const { message, subject: { path }, evidence: { duplicateId, firstPath, duplicatePath } }
        of duplicateDeclarationDiagnostics('lifecycle', 'states', authoredStates, () => 'State ids must be unique.')) {
        add('lifecycle/duplicate-state', message, { collection: 'states', path }, ['give every state a unique id'],
          { id: duplicateId, firstPath, duplicatePath });
      }
    }
    const authoredGroups = asArray(lifecycle.groups);
    if (new Set(authoredGroups.map((group) => group.id)).size !== authoredGroups.length) {
      for (const { message, subject: { path }, evidence: { duplicateId, firstPath, duplicatePath } }
        of duplicateDeclarationDiagnostics('lifecycle', 'groups', authoredGroups, () => 'Group ids must be unique.')) {
        add('lifecycle/duplicate-group', message, { collection: 'groups', path }, ['give every group a unique id'],
          { id: duplicateId, firstPath, duplicatePath });
      }
    }
    mainPath.forEach((id, index) => {
      if (!states.has(id)) {
        add('lifecycle/unknown-main-path-state', `mainPath[${index}] "${id}" is not a state.`, { path: `/mainPath/${index}` },
          ['Check the source for the intended main-path state before replacing this reference.'], { unknownStateId: id, candidates: [] });
      }
    });
    const distinctPath = [...new Set(mainPath)];
    const repeated = distinctPath.length !== mainPath.length;
    const connected = repeated && distinctPath.every((id, index) => states.has(id) && (!index
      || transitions.some(({ from, to }) => from === distinctPath[index - 1] && to === id)));
    if (repeated) {
      add('lifecycle/repeated-main-path-state', 'mainPath lists a state more than once; a return to an earlier phase is a transition, not a repeated step.',
        { path: '/mainPath' }, ['Check the source for the intended happy path. Each state needs one position, and returning to a state needs a transition.'],
        { distinctMainPath: distinctPath });
    }
    transitions.forEach((transition, index) => {
      for (const field of ['from', 'to']) {
        if (states.has(transition[field])) continue;
        const endpoint = field === 'from' ? 'source' : 'target';
        add('lifecycle/unknown-endpoint', `Transition ${index} references unknown ${endpoint} "${transition[field]}".`,
          { collection: 'transitions', path: `/transitions/${index}/${field}`, transition: transition.id ?? null, from: transition.from, to: transition.to },
          ['Check the source for the intended state before replacing this endpoint.'],
          { endpoint, unknownNodeId: transition[field], candidates: [] });
      }
    });
    for (let index = 0; index + 1 < mainPath.length; index += 1) {
      const [from, to] = [mainPath[index], mainPath[index + 1]];
      if (!states.has(from) || !states.has(to)) continue;
      if (!transitions.some((transition) => transition.from === from && transition.to === to)) {
        add('lifecycle/main-path-gap', `mainPath step "${from}" -> "${to}" has no transition.`, { path: `/mainPath/${index}` },
          [`add a transition from "${from}" to "${to}"`, 'remove the state from mainPath if it is not on the happy path']);
      }
    }
    authoredStates.forEach((state, index) => {
      if (state.group !== undefined && !groupLabels.has(state.group)) {
        add('lifecycle/unknown-group', `State "${state.id}" uses unknown group "${state.group}".`,
          { collection: 'states', path: `/states/${index}/group` },
          ['declare the group in groups[], or remove the group reference from this state'],
          { unknownGroupId: state.group });
      }
      const brandRail = brandTopRailProblem(state, preferredWidth(state), TEXT.labelMinimum, 'State');
      if (brandRail) problems.push(brandRail);
      // Preserve the v3 input limits independently of the larger rendered cards.
      for (const [field, name, minimum] of [['label', 'Label', 10], ['sublabel', 'Sublabel', 8], ['tag', 'Tag', 7]]) {
        const value = state[field];
        const needed = Math.ceil(minimumNodeTextWidth(value || '', minimum));
        const available = availableNodeTextWidth(STATE_MAX_W) - (field === 'label' && brandMarkFor(state) ? 26 : 0);
        if (value && needed > available) {
          const path = `/states/${index}/${field}`;
          add('lifecycle/state-text-too-long',
            `${name} "${value}" of state "${state.id}" is wider than the widest ${STATE_MAX_W}px state: it needs ~${needed}px at the ${minimum}px legible minimum, but ${available}px fit.`,
            { collection: 'states', path },
            [`To fit this text on the state, shorten the ${field} while preserving its meaning and keeping any detail that readers need there.`]);
        }
      }
    });
    if (problems.length) {
      if (discoverFixes) {
        const verifyReference = referenceProbe(lifecycle, 'transitions', compileLifecycle,
          { template, sourceEvidence, qualityProfile });
        addReferenceRepairs(diagnostics, verifyReference);
        addCardBackedLabelRepair(lifecycle, 'states', diagnostics.filter(({ code, subject }) =>
          code === 'lifecycle/state-text-too-long' && subject.path.endsWith('/label')), {
          role: 'state', verifyReference,
          fits: state => minimumNodeTextWidth(state.id, TEXT.labelMinimum)
            <= availableNodeTextWidth(STATE_MAX_W) - (brandMarkFor(state) ? 26 : 0),
        });
        const errors = diagnostics.filter(({ severity }) => severity === 'error');
        if (errors.length === 1 && errors[0].code === 'lifecycle/repeated-main-path-state' && distinctPath.length >= 2 && connected) {
          const changes = [{ op: 'replace', path: '/mainPath', value: distinctPath }];
          if (verifyReference(changes, applyRepairChanges)) {
            addVerifiedSceneRepair(lifecycle, diagnostics, {
              kind: 'source-confirmed-main-path', changes, affected: errors,
              condition: 'If first-visit order is the intended happy path in the source, ',
            });
          }
        }
        if (errors.length && errors.every(({ code, subject }) =>
          code === 'lifecycle/state-text-too-long' && subject.path.endsWith('/sublabel'))) {
          addCardBackedSublabelRepair(lifecycle, 'states', diagnostics, { role: 'state', verifyReference, affected: errors });
        }
      }
      throwDiagnosticProblems('Lifecycle validation failed', problems, { subject: { diagramType: 'lifecycle' }, diagnostics });
    }
  }

  function addReferenceRepairs(diagnostics, verifyReference) {
    if (!diagnostics.some(({ code }) => code === 'lifecycle/unknown-endpoint' || code === 'lifecycle/unknown-main-path-state')) return;
    const search = endpointReferenceSearch(lifecycle, 'states');
    const { ids, repairSearchSkipped } = search;
    const reference = ({ code, evidence }) => ({
      id: code === 'lifecycle/unknown-endpoint' ? evidence.unknownNodeId
        : code === 'lifecycle/unknown-main-path-state' ? evidence.unknownStateId : undefined,
      verifiedEvidence: code === 'lifecycle/unknown-endpoint' ? id => ({ verifiedNodeId: id }) : undefined,
    });
    const skipVerify = groupedReferenceDiagnostics(diagnostics, reference);
    for (const diagnostic of diagnostics) {
      if (diagnostic.code !== 'lifecycle/unknown-main-path-state') continue;
      const { subject: { path }, evidence, supportedFixes } = diagnostic;
      if (repairSearchSkipped) {
        evidence.repairSearchSkipped = repairSearchSkipped;
        continue;
      }
      const index = Number(path.split('/').at(-1));
      const candidates = ids.filter(id => !spineIndex.has(id) && oneEditAway(evidence.unknownStateId, id));
      evidence.candidates = candidates;
      if (candidates.length > 1) {
        supportedFixes.unshift(`Check the source to distinguish the declared ids ${candidates.map(id => JSON.stringify(id)).join(', ')}.`);
        continue;
      }
      const [id] = candidates;
      if (candidates.length === 1 && !skipVerify.has(diagnostic)
        && verifyReference(id, (candidate, value) => { candidate.mainPath[index] = value; })) {
        evidence.verifiedStateId = id;
        supportedFixes.unshift(`if ${JSON.stringify(id)} is the intended main-path state in the source, set ${path} to ${JSON.stringify(id)}`);
      }
    }
    addEndpointReferenceRepairs(diagnostics, {
      diagramType: 'lifecycle', ...search, verifyReference, allowSelfEdges: true, skipVerify,
      rank(eligible, { field, otherId }) {
        const pathIndex = spineIndex.get(otherId);
        const adjacent = pathIndex === undefined ? undefined : mainPath[pathIndex + (field === 'from' ? -1 : 1)];
        return eligible.sort((a, b) => Number(b === adjacent) - Number(a === adjacent));
      },
    });
    addReferenceBundles(lifecycle, 'states', diagnostics, {
      role: 'state', verifiedField: 'verifiedStateId', verifyReference, reference,
    });
  }

  function contentHeight(state) {
    return BASE_STATE_HEIGHT + 17 * (wrapped.get(state.id)?.size ?? 0);
  }
  function heightLimit(state) {
    const height = contentHeight(state);
    return Math.max(height * 1.6, height + 2 * PORT_STEP);
  }
  function oversizedState() {
    return [...states.values()].find(state => state.height > heightLimit(state));
  }

  function validateLayout() {
    const problems = [];
    const diagnostics = [];
    const tall = oversizedState();
    if (tall) {
      const message = `Transition ports exceed the height budget for state "${tall.id}".`;
      problems.push(message);
      diagnostics.push({ code: 'lifecycle/crowded-side-transitions', severity: 'error', message,
        subject: { diagramType: 'lifecycle', collection: 'states', id: tall.id } });
    }
    // The common width factor cancels when comparing the two text lines.
    const widthDriver = (transition) => {
      const label = textUnits(transition.label || '') * LABEL_FONT;
      const note = textUnits(transition.note || '') * NOTE_FONT;
      return label === note ? 'label+note' : label > note ? 'label' : 'note';
    };
    const preserveConditions = 'preserve every condition; shorten wording only, or move complete detail to a card explicitly associated with the same transition; shorter wording may not resolve other layout constraints';
    if (viewBox[0] > readableWidthBudget) {
      // A labelled main-path step widens its gap past the default spacing.
      const wideStepLabels = mainPath.slice(0, -1).flatMap((id, index) => {
        const edge = spineEdges.get(index);
        const excessPx = edge && hasLabel(edge) ? Math.round(labelBox(edge).width + 26 - spacing.spineGap) : 0;
        return excessPx > 0 ? [{ from: edge.from, to: edge.to, label: edge.label || edge.note, excessPx, widthDriver: widthDriver(edge) }] : [];
      }).sort((a, b) => b.excessPx - a.excessPx);
      const widenerLabels = [...spacingWideners].map((transition) => `"${transition.label || transition.note}"`);
      const labelFixes = [
        ...(widenerLabels.length ? [`relieve the routes crowding ${widenerLabels.join(', ')}: those label/note boxes found no clear spot at the base spacing, so lower-row and route spacing grew; main-path gap growth is bounded by the text readability budget. Only equivalent exits with identical labels, notes and variants can share an arrow; keep distinct notes separate, or move a secondary transition elsewhere`] : []),
        ...(wideStepLabels.length ? [`review the width-driving main-path transition text: ${wideStepLabels.map((step) => `"${step.from}" -> "${step.to}" ${step.widthDriver.replace('+', ' and ')} (+${step.excessPx}px)`).join(', ')}; ${preserveConditions}`] : []),
      ];
      const message = `The lifecycle is ${viewBox[0]}px wide; at ${smallestText}px text it stays readable on a desktop only up to ${readableWidthBudget}px.${wideStepLabels.length ? ` Transition labels or notes widen their main-path gaps.` : ''}`;
      diagnostics.push({
        code: 'lifecycle/too-wide', severity: 'error', message,
        subject: { diagramType: 'lifecycle', path: '/mainPath' },
        evidence: { viewBoxWidth: viewBox[0], budgetPx: readableWidthBudget, spineFloorPx, mainPathStates: mainPath.length, lowerRowStates: offStates.length, wideStepLabels, spacingWideners: [...spacingWideners].map((transition) => ({ from: transition.from, to: transition.to, label: transition.label || transition.note, widthDriver: widthDriver(transition) })) },
        supportedFixes: [...labelFixes, 'shorten state labels and sublabels', 'move secondary phases off mainPath or merge adjacent phases', 'split the lifecycle into two diagrams'],
      });
      problems.push(message);
    }
    for (const transition of geometry.unplacedLabels) {
      const message = `Transition "${transition.from}" -> "${transition.to}" label "${transition.label || transition.note}" cannot be placed clear of nearby routes.${transition.note ? ' Its note contributes to the label box; the box size and nearby geometry both affect placement.' : ''}`;
      diagnostics.push({
        code: 'lifecycle/label-unplaced', severity: 'error', message,
        subject: { diagramType: 'lifecycle', collection: 'transitions', index: transitions.indexOf(transition), from: transition.from, to: transition.to },
        evidence: { widthDriver: widthDriver(transition) },
        supportedFixes: [`review the transition ${transition.note ? transition.label ? 'label and note' : 'note' : 'label'} wording; ${preserveConditions}`, 'only equivalent exits with identical labels, notes and variants can share one arrow; keep distinct notes on separate exits without removing them to force sharing'],
      });
      problems.push(message);
    }
    if (problems.length) throwDiagnosticProblems('Lifecycle layout validation failed', problems, { subject: { diagramType: 'lifecycle' }, diagnostics });
  }

  // ---------------------------------------------------------------- canvas

  function legendCatalog() {
    const config = lifecycle.meta?.legend;
    const kinds = Object.keys(typeClass);
    const presentKinds = new Set([...states.values()].map((state) => state.type));
    // The initial marker is always present, but only a real state can drive a Lens.
    const catalog = kinds.map((kind) => ({
      kind,
      label: i18nText(lifecycle.meta.locale, `legend.lifecycle.${kind}`),
      swatchWidth: kind === 'start' ? 26 : undefined,
      interactive: presentKinds.has(kind),
    }));
    presentKinds.add('start');
    // The start marker and final ring remain meaningful in a change review.
    const entries = reviewLegendEntries(changeReview, resolveLegend(config, catalog, presentKinds), config,
      kinds.filter(kind => kind !== 'start'));
    const changeEntries = changeLegendEntries(changeReview, config, lifecycle.meta.locale);
    // By default the final ring only joins other entries; an explicit visible: true keeps it alone.
    const finalVisible = config?.entries?.final?.visible;
    if ((entries.length || changeEntries.length || finalVisible === true) && config?.mode !== 'hidden'
      && finalVisible !== false && [...states.values()].some(isFinal)) {
      const label = config?.entries?.final?.label || i18nText(lifecycle.meta.locale, 'legend.lifecycle.final');
      entries.push({ kind: 'final', label, interactive: false, present: true, swatchWidth: 16 });
    }
    return [...entries, ...changeEntries];
  }
  if (geometry.unplacedLabels.some(edge => edge.from === edge.to && kindOf.get(edge) === 'arc')) {
    geometry = retryTopSelfLoop(geometry);
  }

  function retryTopSelfLoop(original) {
    const originalStates = [...states.values()].map(state => ({ ...state }));
    const failedLoops = original.unplacedLabels.filter(edge => edge.from === edge.to && kindOf.get(edge) === 'arc');
    for (const ports of ['partner', 'even']) {
      const candidate = withIsolatedDiagnosticRecording(() => {
        try {
          return layoutTopSelfLoop(ports, failedLoops);
        } catch (error) {
          // Different gap widths can reorder the lower row and crowd a side.
          if (!error.archifyDiagnostics?.some(({ code }) => code === 'lifecycle/crowded-side-transitions')) throw error;
          return null;
        }
      });
      if (candidate && clearLayout(candidate)) return candidate;
    }
    for (const state of originalStates) Object.assign(states.get(state.id), state);
    return original;
  }

  function clearLayout(candidate) {
    if (candidate.unplacedLabels.length) return false;
    const width = widthFor(candidate);
    if (width > readableWidthBudget) return false;
    const height = heightWithLegend(candidate.contentBottom, legendFor(width));
    const paths = new Map([...candidate.routes].map(([edge, route]) => [edge, drawnTransition(edge, route.points)]));
    return routeSceneIsClear(candidate, [width, height], paths);
  }

  function layoutTopSelfLoop(ports, failedLoops) {
    const topSelfLoops = new Set(failedLoops);
    const options = { ...baseSpacing, ports, clearanceRetry: true, topSelfLoops };
    let candidate = layout(options);
    for (const edge of candidate.unplacedLabels) {
      if (edge.from === edge.to && kindOf.get(edge) === 'arc') topSelfLoops.add(edge);
    }
    if (topSelfLoops.size > failedLoops.length) candidate = layout(options);
    const spineGaps = [...minimumSpineGaps];
    for (const [edge, route] of candidate.routes) {
      const a = spineIndex.get(edge.from);
      const b = spineIndex.get(edge.to);
      if (kindOf.get(edge) !== 'arc' || route.labelMode !== 'on' || !hasLabel(edge) || Math.abs(a - b) !== 1) continue;
      const [, p, q] = route.points;
      const shortfall = Math.ceil(inlineReturnSpan(labelBox(edge)) - Math.abs(q[0] - p[0]));
      if (shortfall <= 0) continue;
      const gap = Math.min(a, b);
      const baselineGap = Math.max(baseSpacing.spineGap, minimumSpineGaps[gap]);
      spineGaps[gap] = Math.max(spineGaps[gap], baselineGap + shortfall);
    }
    return spineGaps.some((gap, index) => gap > minimumSpineGaps[index])
      ? layout({ ...options, spineGaps }) : candidate;
  }

  function widthFor(scene) {
    const width = Math.max(640, Math.ceil(scene.contentRight + MARGIN_X));
    if (!reflow || width <= readableWidthBudget) return width;
    // An outer caption can extend past the last state. Keep at least
    // half the right margin instead of widening past the desktop limit
    // for empty space alone. The complete ink still has to fit.
    return Math.max(readableWidthBudget, Math.ceil(scene.contentRight + MARGIN_X / 2));
  }
  function layoutLoopLanes(ports, failedLoops) {
    const failedStates = new Set(failedLoops.map(edge => edge.from));
    const topSelfLoops = new Set(ofKind('arc').filter(edge => edge.from === edge.to && hasLabel(edge) && failedStates.has(edge.from)));
    const options = { ...baseSpacing, ports, clearanceRetry: true, topSelfLoops, loopLanes: true,
      spineGaps: minimumSpineGaps.map(gap => Math.max(baseSpacing.spineGap, gap)), leftPad: 0, rightPad: 0 };
    let scene;
    for (let round = 0; round < SPACING_ROUNDS; round++) {
      scene = layout(options);
      let leftDelta = 0, rightDelta = 0;
      const nextGaps = [...options.spineGaps];
      const right = Math.max(...[...states.values()].map(state => state.x + state.width));
      for (const edge of scene.horizontalOnly) {
        const { x, width } = scene.placedLabels.get(edge);
        leftDelta = Math.max(leftDelta, Math.ceil(8 - x));
        rightDelta = Math.max(rightDelta, Math.ceil(x + width + 8 - right - MARGIN_X - options.rightPad));
      }
      if (round === 0) {
        for (const [edge, route] of scene.routes) {
          const from = spineIndex.get(edge.from), to = spineIndex.get(edge.to);
          if (kindOf.get(edge) !== 'arc' || !hasLabel(edge) || Math.abs(from - to) !== 1) continue;
          const gap = Math.min(from, to);
          const [, start, end] = route.points;
          const deficit = Math.ceil(inlineReturnSpan(labelBox(edge)) - Math.abs(start[0] - end[0]));
          nextGaps[gap] = Math.max(nextGaps[gap], options.spineGaps[gap] + deficit);
        }
      }
      if (widthFor(scene) > readableWidthBudget ||
          (!leftDelta && !rightDelta && nextGaps.every((gap, index) => gap === options.spineGaps[index]))) break;
      options.leftPad += leftDelta;
      options.rightPad += rightDelta;
      options.spineGaps = nextGaps;
    }
    return scene;
  }
  function legendFor(width) {
    return legendFootprint(legendEntries, { width: width - 80 });
  }
  function heightWithLegend(bottom, legend) {
    return Math.ceil(bottom + (legendEntries.length ? 78 + legend.extraHeight : 32));
  }
  const canvasWidth = widthFor(geometry);
  const legend = legendFor(canvasWidth);
  const heightFor = bottom => heightWithLegend(bottom, legend);
  let viewBox = [canvasWidth, heightFor(geometry.contentBottom)];
  function fitCandidate(mode) {
    return withIsolatedDiagnosticRecording(() => {
      try {
        // Each compile measures and positions its own states. A rejected
        // candidate leaves the original width failure and geometry intact.
        const candidate = compileLifecycle(lifecycle, {
          template, sourceEvidence, qualityProfile, discoverFixes: false, fit: mode,
        });
        if (!candidate) return null;
        const svg = candidate.renderSvg();
        if (candidate.hasVisibleLegend && !svg.includes(' data-legend=""')) return null;
        if (template && !repairOutputIsClean(renderDiagramHtml({
          template, diagramType: 'lifecycle', meta: lifecycle.meta, cards: lifecycle.cards,
          sourceEvidence, diagram: lifecycle, svg,
        }), qualityProfile)) return null;
        return { ...candidate, renderSvg: () => svg };
      } catch (error) {
        if (!error.archifyDiagnostics?.length) throw error;
        return null;
      }
    }, { capture: true });
  }
  const stateSteps = new Map();
  mainPath.forEach((id, index) => stateSteps.set(id, index));
  for (const [index, transition] of transitions.entries()) {
    if (!stateSteps.has(transition.to)) stateSteps.set(transition.to, index + 1);
  }

  if (canCallOut && (geometry.unplacedLabels.length === 1 || (foldOneGap && canvasWidth > readableWidthBudget))) {
    const saved = [...states.values()].map(state => ({ ...state }));
    let scene = geometry;
    if (foldOneGap && canvasWidth > readableWidthBudget) {
      // The full-ink probe also checks sibling arrowheads. Reserve
      // room beyond the mask on both sides of each remaining caption.
      const spineGaps = minimumSpineGaps.map(gap => gap + 20);
      spineGaps[leaderGap] = baseSpacing.spineGap;
      scene = layoutWithPorts({ ...baseSpacing, spineGaps });
      scene.unplacedLabels = [...new Set([...scene.unplacedLabels, spineEdges.get(leaderGap)])];
    }
    if (scene.unplacedLabels.length === 1) {
      const paths = new Map([...scene.routes].map(([edge, route]) => [edge, drawnTransition(edge, route.points)]));
      // Include the relocated caption in the canvas and move the legend
      // below it. The original canvas was sized for the rejected position.
      const bounds = candidate => {
        const boxes = [...states.values(), ...candidate.frames, ...candidate.placedLabels.values()];
        const points = [...candidate.routes.values()].flatMap(route => route.points);
        const contentRight = Math.max(...boxes.map(b => b.x + b.width), ...points.map(p => p[0]));
        const contentBottom = Math.max(...boxes.map(b => b.y + b.height), ...points.map(p => p[1]));
        const width = widthFor({ contentRight });
        return { contentRight, contentBottom, size: [width, heightWithLegend(contentBottom, legendFor(width))] };
      };
      const candidate = leaderCaptions(scene, states, paths, captions, next =>
        routeSceneIsClear(next, bounds(next).size, paths));
      if (candidate) {
        const { contentRight, contentBottom, size } = bounds(candidate);
        geometry = { ...candidate, contentRight, contentBottom };
        viewBox = size;
        validateLayout();
        return { renderSvg, hasVisibleLegend: legendEntries.length > 0 };
      }
    }
    for (const state of saved) Object.assign(states.get(state.id), state);
  }
  if (foldOneGap && spineFloorPx > readableWidthBudget) {
    const fitted = fitBranches();
    if (fitted) return fitted;
  }
  if (!compactSpine && canvasWidth > readableWidthBudget && spineFloorPx <= readableWidthBudget
      && !geometry.unplacedLabels.length) {
    const compact = fitCandidate('compact');
    if (compact) return compact;
  }
  const failedLoops = geometry.unplacedLabels.filter(edge => edge.from === edge.to && kindOf.get(edge) === 'arc');
  if (!compactSpine && failedLoops.length && transitions.length <= 80) {
    const original = geometry;
    const originalViewBox = viewBox;
    const originalStates = [...states.values()].map(state => ({ ...state }));
    for (const ports of ['partner', 'even']) {
      const svg = withIsolatedDiagnosticRecording(() => {
        try {
          const candidate = layoutLoopLanes(ports, failedLoops);
          const width = widthFor(candidate);
          if (candidate.unplacedLabels.length || width > readableWidthBudget) return null;
          const candidateLegend = legendFor(width);
          const height = bottom => heightWithLegend(bottom, candidateLegend);
          geometry = terminalExitBypass(candidate, [width, height(candidate.contentBottom)], height) ?? candidate;
          viewBox = [width, height(geometry.contentBottom)];
          const paths = new Map([...geometry.routes].map(([edge, route]) => [edge, drawnTransition(edge, route.points)]));
          if (!routeSceneIsClear(geometry, viewBox, paths)) return null;
          exposeReturnRails(height);
          const svg = renderSvg();
          if (legendEntries.length && !svg.includes(' data-legend=""')) return null;
          if (template && !repairOutputIsClean(renderDiagramHtml({
            template, diagramType: 'lifecycle', meta: lifecycle.meta, cards: lifecycle.cards,
            sourceEvidence, diagram: lifecycle, svg,
          }), qualityProfile)) return null;
          return svg;
        } catch (error) {
          if (!error.archifyDiagnostics?.length) throw error;
          return null;
        }
      }, { capture: true });
      if (svg) return { renderSvg: () => svg, hasVisibleLegend: legendEntries.length > 0 };
    }
    geometry = original;
    viewBox = originalViewBox;
    for (const state of originalStates) Object.assign(states.get(state.id), state);
  }
  if (canReflow && spineFloorPx <= readableWidthBudget
      && (canvasWidth > readableWidthBudget || geometry.unplacedLabels.length)) {
    const fitted = fitBranches();
    if (fitted) return fitted;
  }
  const automatic = rendererEnv().ARCHIFY_AUTOMATIC_REFLOW === '1';
  if ((layered || !compactSpine) && automatic && geometry.unplacedLabels.length
      && canvasWidth <= readableWidthBudget && !oversizedState()) {
    const paths = new Map([...geometry.routes].map(([edge, route]) => [edge, drawnTransition(edge, route.points)]));
    const candidate = leaderCaptions(geometry, states, paths, captions,
      scene => routeSceneIsClear(scene, viewBox, paths));
    if (candidate) {
      geometry = candidate;
      validateLayout();
      return { renderSvg, length: routeLength(geometry.routes), hasVisibleLegend: legendEntries.length > 0 };
    }
  }
  if (!compactSpine && automatic && (canvasWidth > readableWidthBudget || geometry.unplacedLabels.length || oversizedState())) {
    const snapshot = [...states.values()].map(state => ({ ...state }));
    const oldCaptions = new Map(captions);
    function resetCards() {
      for (const state of snapshot) Object.assign(states.get(state.id), state, { height: contentHeight(state) });
    }
    const labeled = transitions.filter(e => e.label || e.note);
    const cap = Math.min(3, Math.ceil(labeled.length * 0.15) - 1);
    for (const edge of transitions) captions.set(edge, measureCaption(edge, 150, true));
    labeled.sort((a, b) => captions.get(b).width - captions.get(a).width);
    const badges = new Map();
    for (let count = 0; count <= Math.max(0, cap); count++) {
      resetCards();
      if (count) {
        const edge = labeled[count - 1];
        badges.set(edge, count);
        captions.set(edge, measureCaption({ ...edge, label: String(count), note: '' }));
      }
      const next = serpentine(states, mainPath, transitions, captions);
      if (!next) break;
      const width = widthFor(next);
      if (width > readableWidthBudget) continue;
      if (count) {
        next.badges = badges;
        next.degradationRung = 4;
        const top = next.contentBottom + 24;
        let y = top + 24;
        const entries = [];
        for (const [edge, number] of badges) {
          entries.push(`<text x="48" y="${y}">${number}</text>`);
          for (const value of [edge.label, edge.note]) {
            for (const line of identifierLines(value, Math.floor((width - 130) / 7), Infinity)) {
              entries.push(`<text x="80" y="${y}">${esc(line)}</text>`);
              y += 18;
            }
          }
          y += 6;
        }
        next.contentBottom = y;
        next.keySvg = `<g class="t-primary" font-size="12"><rect x="32" y="${top}" width="${width - 64}" height="${y - top}" rx="8" fill="none" stroke="currentColor"/>${entries.join('')}</g>`;
      }
      const size = [width, heightWithLegend(next.contentBottom, legendFor(width))];
      const paths = new Map([...next.routes].map(([edge, route]) => [edge, drawnTransition(edge, route.points)]));
      if (routeSceneIsClear(next, size, paths)) {
        geometry = next;
        viewBox = size;
        validateLayout();
        return { renderSvg, hasVisibleLegend: legendEntries.length > 0 };
      }
    }
    // Shared exits, return cycles and side-to-side transitions cannot
    // use the paired-row layout. Allocate dedicated side channels.
    for (const measure of [244, 192, 144]) {
      resetCards();
      for (const edge of transitions) captions.set(edge, measureCaption(edge, measure, true, 12));
      const result = stackedRoutes([...states.values()], mainPath, transitions, e => captions.get(e), mainPath[0], heightLimit);
      if (!result) break;
      const routes = new Map(), placedLabels = new Map(), paths = new Map();
      for (const [edge, { points, segment = 0, label }] of result.paths) {
        routes.set(edge, { points, segment, labelMode: 'on' });
        paths.set(edge, drawnTransition(edge, points));
        if (hasLabel(edge)) placedLabels.set(edge, { ...label, onRoute: true,
          cx: label.x + label.width / 2, cy: label.y + label.height / 2 });
      }
      const next = { routes, placedLabels, contentRight: result.contentRight, contentBottom: result.contentBottom,
        frames: [], junctions: [], unplacedLabels: [], degradationRung: 3 };
      // The outer channels already include both canvas margins.
      const width = Math.max(640, Math.ceil(next.contentRight));
      const size = [width, heightWithLegend(next.contentBottom, legendFor(width))];
      if (!routeSceneIsClear(next, size, paths)) continue;
      geometry = next;
      viewBox = size;
      validateLayout();
      return { renderSvg, hasVisibleLegend: legendEntries.length > 0 };
    }
    for (const state of snapshot) Object.assign(states.get(state.id), state);
    for (const [edge, caption] of oldCaptions) captions.set(edge, caption);
  }
  // Preserve the preferred detail size through every normal layout. Only
  // Standard may fit long sublabels within the original v3 card width.
  if (!compactSpine && qualityProfile !== 'showcase' && canvasWidth > readableWidthBudget
      && [...states.values()].some(state => state.sublabel)) {
    const fitted = fitCandidate('fitSublabels');
    if (fitted) return fitted;
  }
  validateLayout();
  const bypass = terminalExitBypass(geometry, viewBox, heightFor);
  if (bypass) {
    geometry = bypass;
    viewBox = [canvasWidth, heightFor(geometry.contentBottom)];
  }
  if (compactSpine) {
    const paths = new Map([...geometry.routes].map(([edge, route]) => [edge, drawnTransition(edge, route.points)]));
    if (!routeSceneIsClear(geometry, viewBox, paths)) return null;
  }

  if (canReflow && rowCount > 1 && !bypass) {
    const singles = ofKind('between').filter(edge => !bracketOf.has(edge));
    const paths = singles.map(edge => drawnTransition(edge, geometry.routes.get(edge).points).path);
    let crossings = 0;
    for (let i = 0; i < paths.length && crossings < 2; i++) {
      for (let j = 0; j < i; j++) crossings += visibleCrossings(paths[i], paths[j], 2).length;
    }
    if (crossings >= 2) {
      // When the original already fits, avoid trading a crossing for a
      // diagram full of long detours. Try tighter rows only when necessary.
      const fitted = fitBranches(routeLength(geometry.routes) * 1.5);
      if (fitted) return fitted;
    }
  }

  // Apply these moves last. Allocating space for a long retry label
  // first can push another caption out of an otherwise clear scene.
  exposeReturnRails(heightFor);

  function exposeReturnRails(heightForBottom) {
    const { placedLabels, routes } = geometry;
    let paths;
    for (const [edge, rect] of placedLabels) {
      if (!rect.onRoute) continue;
      const { points, segment } = routes.get(edge);
      if (points.length !== 4 || segment !== 1) continue;
      const [a, b, c, d] = points;
      const side = Math.sign(b[1] - a[1]);
      if (!side || side !== Math.sign(c[1] - d[1])
        || Math.abs(b[0] - c[0]) >= inlineReturnSpan(rect)) continue;
      const cy = b[1] + side * (LABEL_GAP + rect.height / 2);
      const next = { ...rect, cy, y: cy - rect.height / 2, onRoute: false, outsideReturn: true };
      if (next.y < 4 || [...states.values(), ...geometry.frames].some(box => rectsOverlap(next, box, 4))
        || [...placedLabels.values()].some(box => box !== rect && rectsOverlap(next, box, 4))) continue;
      paths ??= [...routes].map(([owner, route]) => drawnTransition(owner, route.points));
      if (paths.some(({ path, marker }) => maskCoversArrowhead(next, marker)
        || drawnPathRectClearance(path, next, LABEL_GAP) < LABEL_GAP - 0.0001)) continue;
      placedLabels.set(edge, next);
      if (next.y + next.height > geometry.contentBottom) {
        geometry.contentBottom = next.y + next.height;
        viewBox = [viewBox[0], heightForBottom(geometry.contentBottom)];
      }
    }
  }

  // ---------------------------------------------------------------- render

  function renderState(state) {
    const fill = typeClass[state.type] || typeClass.neutral;
    const accent = textClass[state.type] || 't-muted';
    const initial = state.id === mainPath[0]
      ? `\n          <g aria-hidden="true" data-lifecycle-initial-marker="">${initialMarkerShape(state.x - 26, state.x - 1, state.cy)}</g>`
      : '';
    const finalBorder = isFinal(state)
      ? `\n          <rect data-lifecycle-final-ring="" x="${state.x + 3}" y="${state.y + 3}" width="${state.width - 6}" height="${state.height - 6}" rx="5" class="${fill}" style="fill: none" stroke-width="1"/>`
      : '';
    return renderNodeCard(state, stateLabels(state), {
      meta: lifecycle.meta, context: groupLabels.get(state.group) || i18nText(lifecycle.meta.locale, 'node.context.lifecycle'),
      stepDetail: 'context', changeFontSize: geometry.degradationRung ? 10 : undefined,
      changeReview, animationStep: stateSteps.get(state.id), fill, accent, extra: finalBorder + initial,
    });
  }

  function variantOf(transition) {
    if (transition.variant) return transition.variant;
    return kindOf.get(transition) === 'spine' ? 'emphasis' : 'default';
  }

  function transitionStrokeWidth(transition) {
    return variantOf(transition) === 'emphasis' ? 1.8 : 1.2;
  }

  function renderTransition(transition, index, ports) {
    const route = geometry.routes.get(transition);
    const variant = variantOf(transition);
    const [cls, fallback] = arrowClassMap[variant] || arrowClassMap.default;
    const marker = changeMarkerFor(transition, fallback, changeReview);
    const strokeWidth = transitionStrokeWidth(transition);
    const d = roundedPath(route.points, CORNER, CONNECTOR_CORNER_CLAMP);
    const junction = route.bracket ? ` data-composition-junction="${esc(route.bracket.key.replaceAll('\u0000', '+'))}"` : '';
    const edge = `          <path ${focusEdgeAttrs(transition.from, transition.to, transition.label || transition.note, index, transition.id)}${changeEdgeAttrs(changeReview, transition)} data-composition-points="${routePointsValue(route.points)}" data-composition-crossover="halo" data-composition-independent="true"${junction} d="${d}" class="${cls}"${animateAttr(lifecycle.meta, 'edge', index)} stroke-width="${strokeWidth}"${portMarkerAttr(ports, index, marker)} marker-end="url(#${marker})"/>`;
    const underlay = `          <path data-graph-role="automatic-crossover-underlay" d="${d}" fill="none" stroke="var(--mask)" stroke-width="${strokeWidth + 4}" stroke-linecap="round" stroke-linejoin="round" pointer-events="none"/>`;
    return `        <g data-graph-role="automatic-crossover" style="--step:${index}">\n${underlay}\n${edge}\n        </g>`;
  }

  function renderLabel(transition, index) {
    const rect = geometry.placedLabels.get(transition);
    if (!rect) return '';
    const variant = variantOf(transition);
    const accent = variant === 'default' ? 't-muted' : edgeLabelAccent(variant);
    const baseline = rect.y + (transition.label ? 11.5 : 11);
    const prefix = renderChangeEdgePrefix(transition);
    const { labels, notes, read } = labelBox(transition);
    const label = labels.length
      ? `\n          <text x="${rect.cx}" y="${baseline}" class="${accent}" font-size="${LABEL_FONT}" text-anchor="middle">${lineSpans(labels, rect.cx, LINE_STEP, prefix)}</text>`
      : '';
    const note = notes.length
      ? `\n          <text data-detail="fine" x="${rect.cx}" y="${baseline + labels.length * LINE_STEP}" class="t-muted" font-size="${NOTE_FONT}" text-anchor="middle">${lineSpans(notes, rect.cx, LINE_STEP, labels.length ? '' : prefix)}</text>`
      : '';
    const clip = labels.length && notes.length
      ? readLabelClipAttr(rect, read, reflow || notes.length > 1 || rect.outsideReturn ? readOffset(geometry.routes.get(transition), rect, read) : null) : '';
    const readPill = labels.length && notes.length ? readLabelPillAttr(rect, read) : '';
    const pill = edgeLabelPillAttrs(rect.height, variant);
    const badge = geometry.badges?.get(transition);
    const leader = rect.leader ? `<line ${rect.leader} stroke="currentColor" stroke-width="1" data-label-leader="true"/>` : '';
    return `        ${leader}<g${badge ? ` data-label-badge="${badge}"` : ''} data-detail="${transition.label ? 'context' : 'fine'}" ${focusEdgeAttrs(transition.from, transition.to, transition.label || transition.note, index, transition.id)}${changeEdgeAttrs(changeReview, transition)}${clip}>
          <rect x="${rect.x}" y="${rect.y}" width="${rect.width}" height="${rect.height}" rx="${pill.rx}" class="${pill.className}"${readPill}/>${label}${note}
        </g>`;
  }

  // Hide the note without leaving the trigger floating several lines from
  // the stroke. The read plate always remains inside the full measured box.
  function readOffset(route, rect, read) {
    const dy = rect.height - read.height;
    if (route.labelMode === 'above' || rect.outsideReturn) return { x: 0, y: rect.cy < route.points[route.segment][1] ? dy : 0 };
    return { x: -(rect.side || 0) * (rect.width - read.width) / 2, y: dy / 2 };
  }

  function initialMarkerShape(dotX, tipX, y) {
    return `<circle cx="${dotX}" cy="${y}" r="4.5" style="fill: var(--arrow-emphasis)"/><path d="M ${dotX + 4.5} ${y} L ${tipX - 6} ${y}" class="a-emphasis" stroke-width="1.4"/><path d="M ${tipX - 7} ${y - 3.5} L ${tipX} ${y} L ${tipX - 7} ${y + 3.5} Z" style="fill: var(--arrow-emphasis)"/>`;
  }

  function renderSwatch(entry) {
    const changeSwatch = renderChangeLegendSwatch(entry);
    if (changeSwatch) return changeSwatch;
    if (entry.kind === 'start') return initialMarkerShape(entry.x + 4.5, entry.x + 24, entry.baseline - 3.5);
    if (entry.kind === 'final') {
      return `<rect x="${entry.x}" y="${entry.baseline - 8}" width="14" height="9" rx="2" class="c-external" stroke-width="1"/><rect x="${entry.x + 2.5}" y="${entry.baseline - 5.5}" width="9" height="4" rx="1" class="c-external" style="fill: none" stroke-width="0.8"/>`;
    }
    return `<rect x="${entry.x}" y="${entry.baseline - 8}" width="14" height="9" rx="2" class="${typeClass[entry.kind] || 'c-external'}" stroke-width="1"/>`;
  }

  function renderLegend() {
    return renderResolvedLegend({
      entries: legendEntries,
      locale: lifecycle.meta.locale,
      layout: {
        x: 40,
        baselineY: viewBox[1] - 32,
        width: viewBox[0] - 80,
        minTitleY: geometry.contentBottom + 12,
        unfit: lifecycle.meta?.legend === undefined ? 'hide' : 'error',
        diagramType: 'lifecycle',
      },
      renderSwatch,
    });
  }

  function renderSvg() {
    const edgeKeys = new Map(transitions.map((transition, index) => [transition, index]));
    const junctions = geometry.junctions.map(([x, y, , members]) => {
      const keys = [...members].map(transition => edgeKeys.get(transition)).join(' ');
      return `        <circle cx="${x}" cy="${y}" r="${JUNCTION_DOT_RADIUS}" data-lifecycle-junction="" data-connector-junction="branch" data-junction-keys="${keys}" class="m-default" stroke="var(--mask)" stroke-width="${JUNCTION_HALO_WIDTH * 2}" paint-order="stroke" aria-hidden="true"/>`;
    }).join('\n');
    const ports = portDotRoutes(transitions.map(transition => geometry.routes.get(transition)));
    const frames = geometry.frames.map((rect) => `        <rect x="${rect.x}" y="${rect.y}" width="${rect.width}" height="${rect.height}" rx="14" data-lifecycle-frame=""${rect.direction ? ` data-terminal-flow="${rect.direction}"` : ''} fill="none" stroke="var(--arrow)" stroke-opacity="0.55" stroke-width="1" stroke-dasharray="1.5 3.5" stroke-linecap="round" aria-hidden="true"/>`).join('\n');
    const fitCards = !grid && lifecycle.cards?.length ? ' data-reader-fit-cards=""' : '';
    const reading = ` data-reader-min-text="${smallestText}" data-reader-primary-text="${TEXT.labelMinimum}"`;
    return `      <svg viewBox="0 0 ${viewBox[0]} ${viewBox[1]}" data-reader-fit="width-first"${fitCards}${reading} data-lifecycle-layout="main-path-v3"${geometry.degradationRung ? ` data-degradation-rung="${geometry.degradationRung}"` : ''} ${svgRootAttrs(lifecycle.meta, undefined, rendererEnv().ARCHIFY_QUALITY_PROFILE)} data-motion-choreography="walk">
${legendEntries.length ? `        <style>svg[data-lifecycle-layout] [data-legend-count-badge] text { font-size: 10px }</style>` : ''}
${svgAccessibleText(lifecycle.meta, 'lifecycle')}
${renderDefinitions(changeMarkerDefinitions(changeReview, { connector: true }), { connector: true })}

        <!-- Background Grid -->
        <rect width="100%" height="100%" fill="url(#grid)" />

        <!-- Composite phases -->
${frames}

        <!-- Transition paths -->
${transitions.map((transition, index) => renderTransition(transition, index, ports)).join('\n')}
${junctions}

        <!-- States -->
${[...states.values()].map(renderState).join('\n\n')}

        <!-- Transition labels -->
${transitions.map(renderLabel).filter(Boolean).join('\n')}

${geometry.keySvg ? `        ${geometry.keySvg}\n` : ''}        <!-- Legend -->
${renderLegend()}
      </svg>`;
  }

  return { renderSvg, length: reflow ? routeLength(geometry.routes) : 0, hasVisibleLegend: legendEntries.length > 0 && lifecycle.meta?.legend?.mode !== 'hidden' };
}

export async function renderFile() {
  const runtime = rendererContext() ?? process;
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const { diagram, template, outPath, sourceEvidence, sourceWarnings } = await loadDiagramWithBrandMarks({
    rendererDir: __dirname,
    diagramType: 'lifecycle',
    defaultExample: 'agent-run.lifecycle.json',
  });

  const { renderSvg } = compileLifecycle(diagram, {
    template, sourceEvidence, qualityProfile: rendererEnv().ARCHIFY_QUALITY_PROFILE || diagram.meta?.quality_profile,
  });
  const svg = renderSvg();
  if (runtime.argv.includes('--layout-json')) {
    runtime.stdout.write(JSON.stringify(layoutReportFromSvg(svg, 'lifecycle'), null, 2) + '\n');
  } else {
    writeDiagram({
      warnings: sourceWarnings,
      outPath,
      template,
      diagramType: 'lifecycle',
      meta: diagram.meta,
      svg,
      cards: diagram.cards,
      sourceEvidence,
      diagram,
      layoutReport: () => layoutReportFromSvg(svg, 'lifecycle'),
    });
  }
}

if (sameEntry(process.argv[1], fileURLToPath(import.meta.url)).status === 'match') {
  await renderFile();
}
