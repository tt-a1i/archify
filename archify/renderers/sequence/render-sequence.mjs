import { identifierLines, lineSpans } from '../shared/wrapped-lines.mjs';
import { reflowTimeline } from './reflow.mjs';
import { rendererEnv, rendererContext } from '../shared/renderer-context.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkRenderOutputHtml } from '../../scripts/check-render-output.mjs';
import { esc, renderDefinitions, renderSemanticSigil, textUnits } from '../shared/utils.mjs';
import { markerTone, portMarkerId } from '../shared/connector-style.mjs';
import { loadDiagramWithBrandMarks, renderDiagramHtml, writeDiagram } from '../shared/cli.mjs';
import { animateAttr, focusEdgeAttrs, focusNodeAttrs, focusNodeTitle, renderDrilldownMark, resolveNodeDrilldowns, wrapSingleChildAnchor, svgAccessibleText, svgRootAttrs } from '../shared/svg-semantics.mjs';
import { duplicateDeclarationDiagnostics, throwDiagnosticError, throwDiagnosticProblems, withIsolatedDiagnosticRecording } from '../shared/diagnostics.mjs';
import { addCardBackedLabelRepair, addCardBackedSublabelRepair, addEndpointReferenceRepairs, addReferenceBundles, addVerifiedSceneRepair,
  applyRepairChanges, canProbeSceneRepairs, endpointReferenceSearch, oneEditAway,
  referenceProbe, repairOutputIsClean, groupedReferenceDiagnostics } from '../shared/reference-repair.mjs';
import { legendFootprint, measureLegend, resolveLegend, renderLegend as renderResolvedLegend } from '../shared/legend.mjs';
import { componentFill, arrowClassMap, rectsOverlap, cleanFlowProblems, cleanCrossingProblems, cleanAmbiguousCorridorProblems, cleanBorderRunProblems, cleanRouteRhythmProblems, cleanLabelRouteClearanceProblems, cleanLabelCanvasContainmentProblems, polylinePath, routePointsValue, asArray, isFinitePoint, edgeLabelAccent } from '../shared/geometry.mjs';
import { availableNodeTextWidth, fittedNodeFontSize, minimumNodeTextWidth } from '../shared/text-fit.mjs';
import { brandLabelFitWidth, brandMetadataFor, brandTopRailProblem, renderBrandMark } from '../shared/brand-marks.mjs';
import { translateMessage as i18nText } from '../shared/i18n.mjs';
import { layoutReportFromSvg } from '../shared/layout-report.mjs';
import { sameEntry } from '../shared/path-semantics.mjs';
import { changeEdgeAttrs, changeEdgeLabelExtraWidth, changeFrameAttrs, changeLegendEntries, changeMarkerDefinitions, changeMarkerFor, changeNodeAttrs, centredTextBox, changeReviewFor, reviewLegendEntries, frameChangeBadgePos, isChangeMarked, nodeChangeBadgePos, renderChangeBadge, renderChangeEdgePrefix, renderChangeLegendSwatch } from '../shared/change-marks.mjs';
import {
  DECLARED_WIDE_READER_RATIO, DESKTOP_READER_DIAGRAM_WIDTH, MIN_PROJECTED_NODE_TEXT_PX,
  minimumReadableSourceTextPx, predictedFixedWidthOverflow,
} from '../shared/desktop-readability.mjs';

const participantTextFit = {
  sublabelPreferred: 7,
  sublabelMinimum: 6,
};

let defaultTemplate;

function evaluateSequence(sequence, {
  reflow = false, wrap = false, discoverFixes = false, qualityProfile = sequence.meta?.quality_profile, clearBars = true,
} = {}) {
  const originalSequence = sequence;
  let exceedsTimelineHeight = false;
  const segmentClearCandidates = new Map();
  const LEGEND_CATALOG = [
    { kind: 'emphasis', className: 'a-emphasis', marker: 'arrowhead-emphasis', strokeWidth: 1.8 },
    { kind: 'return', className: 'a-default', marker: 'arrowhead', dash: '4,4' },
    { kind: 'security', className: 'a-security', marker: 'arrowhead-security' },
    { kind: 'dashed', className: 'a-dashed', marker: 'arrowhead-dashed' },
    { kind: 'default', className: 'a-default', marker: 'arrowhead' },
  ].map((entry) => ({
    ...entry,
    interactive: false,
    swatchWidth: 34,
    swatchGap: 9,
    label: i18nText(sequence.meta.locale, `legend.sequence.${entry.kind}`),
  }));

  // A segment frames the messages inside its time range; its 1-hop context is
  // the participants those messages connect.
  const segmentFrame = (segment) => ({
    ...segment,
    members: asArray(sequence.messages)
      .filter((message) => message.y >= segment.from && message.y <= segment.to)
      .flatMap((message) => [message.from, message.to]),
  });
  const changeReview = changeReviewFor({
    nodes: asArray(sequence.participants),
    edges: asArray(sequence.messages),
    frames: asArray(sequence.segments).map(segmentFrame),
  });

  const presentKinds = new Set(asArray(sequence.messages).map((message) => message.variant || 'default'));
  const legendEntries = [
    ...reviewLegendEntries(changeReview, resolveLegend(sequence.meta?.legend, LEGEND_CATALOG, presentKinds), sequence.meta?.legend),
    ...changeLegendEntries(changeReview, sequence.meta?.legend, sequence.meta.locale),
  ];

  // The legend sits below the timeline content: the last message and its note,
  // activation bars, and segment frames. Its block starts LEGEND_CONTENT_GAP
  // below that content; from the block top to the canvas bottom a one-row legend
  // needs LEGEND_BLOCK_HEIGHT (title glyphs, row, and the 54px baseline inset).
  const LEGEND_CONTENT_GAP = 12;
  const LEGEND_BLOCK_HEIGHT = 86;

  const participantList = asArray(sequence.participants);
  const participantCount = Math.max(1, participantList.length);
  const participantIndexById = new Map(participantList.map((participant, index) => [participant.id, index]));
  const columnFit = sequence.meta?.column_fit || 'spread';
  // Showcase is the fast-authoring default; standard retains legacy label geometry.
  const readableMessages = qualityProfile === 'showcase';
  const messageUnitWidth = readableMessages ? 6.6 : 5.2;
  // Leave the bottom of the opaque mask clear of the arrowhead. Collision
  // checks against other messages still reserve four more pixels.
  const messageMaskHeight = readableMessages ? 14 : 12;
  const messageLabelHeight = messageMaskHeight + 4;
  // Keep short messages narrow. For a long identifier reserve up to
  // 320 source pixels per line at the showcase advance, over three rows.
  const wrappedMessages = new Map();
  function messageLines({ label }) {
    if (!wrap) return [label];
    if (!wrappedMessages.has(label)) {
      const units = Math.min(Math.floor(320 / messageUnitWidth), Math.max(24, Math.ceil(textUnits(label) / 3)));
      wrappedMessages.set(label, identifierLines(label, units));
    }
    return wrappedMessages.get(label);
  }
  const extraHeight = m => (messageLines(m).length - 1) * 16;
  const messageLabelWidth = (message) => Math.max(34, Math.max(...messageLines(message).map(textUnits)) * messageUnitWidth + 12) + changeEdgeLabelExtraWidth(message);
  const segmentLabelWidth = (segment) => Math.max(42, textUnits(segment.label) * 5.2 + 14);
  const readableCanvasWidth = Math.floor(DESKTOP_READER_DIAGRAM_WIDTH * participantTextFit.sublabelPreferred / MIN_PROJECTED_NODE_TEXT_PX);
  const columnGutter = 16;
  const rowWidth = width => 80 + participantCount * width + (participantCount - 1) * columnGutter;
  // Start 12px past the arrow and leave 6px beyond a 5px activation bar.
  const NOTE_ARROW_INSET = 7;
  const NOTE_TEXT_INSET = 12;
  const NOTE_LIFELINE_CLEARANCE = 11;
  const detailSize = 10;

  const spreadParticipantWidth = (canvasWidth) => Math.max(86,
    Math.min(190, Math.round((canvasWidth - 124) / participantCount) - 24));
  function spreadColumnGeometry(canvasWidth, width = spreadParticipantWidth(canvasWidth)) {
    const span = participantCount * width + (participantCount - 1) * columnGutter;
    const margin = Math.max(40, Math.min(62, canvasWidth - 40 - span));
    return { width, margin, gap: participantCount > 1
      ? Math.max(width + columnGutter, (canvasWidth - 40 - margin - width) / (participantCount - 1)) : 108 };
  }

  const automaticShowcase = readableMessages && !sequence.meta?.viewBox && columnFit === 'spread';
  const avoidBars = clearBars && automaticShowcase && sequence.activations?.length;
  const activationHalfWidth = 5;
  const barClearance = 2;
  const maskTop = message => message.y - 20 - extraHeight(message);
  const spansMask = (message, start, end) => start < message.y - 20 + messageMaskHeight && end > maskTop(message);
  let adjustedForBars = false;
  function sublabelMinimumAt(canvasWidth) {
    return automaticShowcase
      ? Math.max(participantTextFit.sublabelMinimum, Math.ceil(minimumReadableSourceTextPx(canvasWidth) * 10) / 10)
      : participantTextFit.sublabelMinimum;
  }

  const selfMessageLayout = {
    minimumWidth: 56,
    labelPadding: 15,
    height: 42,
    canvasMargin: 40,
    lifelineClearance: 18,
  };

  const selfMessageDirection = index => participantCount > 1 && index === participantCount - 1 ? -1 : 1;
  const selfMessageWidth = labelWidth => Math.max(selfMessageLayout.minimumWidth, labelWidth + selfMessageLayout.labelPadding);

  function selfMessageGeometry(message, cx, index) {
    const direction = selfMessageDirection(index);
    const start = cx + direction * 7;
    const outer = cx + direction * selfMessageWidth(messageLabelWidth(message));
    return {
      self: true, direction, start, end: start, outer, center: (start + outer) / 2,
      points: [[start, message.y], [outer, message.y],
        [outer, message.y + selfMessageLayout.height], [start, message.y + selfMessageLayout.height]],
    };
  }

  function selfMessageBoundary(neighbourCx, direction, width) {
    return direction > 0
      ? (neighbourCx ?? width - selfMessageLayout.canvasMargin) - selfMessageLayout.lifelineClearance
      : (neighbourCx ?? selfMessageLayout.canvasMargin) + selfMessageLayout.lifelineClearance;
  }

  function timelineLabelWidths() {
    let minimumGap = 0;
    const messages = asArray(sequence.messages).flatMap((message) => {
      const from = participantIndexById.get(message.from);
      const to = participantIndexById.get(message.to);
      if (from === undefined || to === undefined) return [];
      const labelWidth = messageLabelWidth(message);
      // A mask trapped between two active neighbours cannot slide away.
      // Only these rows can ask the automatic canvas for more room.
      if (avoidBars && Math.abs(from - to) === 1 && [message.from, message.to].every(id =>
        asArray(sequence.activations).some(bar => bar.participant === id
          && spansMask(message, bar.from, bar.to)))) {
        minimumGap = Math.max(minimumGap, labelWidth + 2 * activationHalfWidth);
      }
      return from === to
        ? [{ column: from, loopWidth: selfMessageWidth(labelWidth) }]
        : [{ column: (from + to) / 2, halfWidth: labelWidth / 2 }];
    });
    const minimumSegmentWidth = Math.max(0, ...asArray(sequence.segments).map((segment) => 56 + segmentLabelWidth(segment) + 48));
    return { messages, minimumSegmentWidth, minimumGap };
  }

  function timelineLabelsFit(canvasWidth, labels, { width, margin, gap } = participantSpreadGeometry(canvasWidth)) {
    if (labels.minimumSegmentWidth > canvasWidth) return false;
    const centerAt = index => margin + width / 2 + index * gap;
    return labels.messages.every(({ column, halfWidth, loopWidth }) => {
      const center = centerAt(column);
      if (loopWidth === undefined) return center - halfWidth >= 0 && center + halfWidth <= canvasWidth;
      const direction = selfMessageDirection(column);
      const neighbourIndex = column + direction;
      const boundary = selfMessageBoundary(
        participantList[neighbourIndex] ? centerAt(neighbourIndex) : null, direction, canvasWidth);
      return loopWidth <= direction * (boundary - center) + 0.0001;
    });
  }

  function automaticCanvasWidth() {
    if (columnFit !== 'spread') return 920;
    const labels = timelineLabelWidths();
    const headerRowFits = (canvasWidth, { width, margin, gap }) =>
      margin + width + (participantCount - 1) * gap <= canvasWidth - 40;
    const participantsFit = (width, minimum = participantTextFit.sublabelMinimum) => participantList.every((participant) => (
      textUnits(participant.label) * 6.8 <= width + 6
      && (!participant.sublabel || minimumNodeTextWidth(participant.sublabel, minimum) <= availableNodeTextWidth(width))
    ));
    let participantWidth = 920;
    if (participantsFit(spreadParticipantWidth(920))) {
      // Few participants can pack below the normal 920px canvas.
      if (participantCount <= 3) {
        for (const candidate of [560, 640, 720, 800, 920]) {
          const box = spreadParticipantWidth(candidate);
          if (participantsFit(box) && candidate >= rowWidth(box) && timelineLabelsFit(candidate, labels)) {
            participantWidth = candidate;
            break;
          }
        }
      }
    } else {
      const needed = Math.max(...participantList.map((participant) => Math.max(
        textUnits(participant.label) * 6.8 - 6,
        participant.sublabel ? minimumNodeTextWidth(participant.sublabel, participantTextFit.sublabelPreferred) + 86 - availableNodeTextWidth(86) : 0,
      )));
      participantWidth = Math.min(readableCanvasWidth, Math.max(920, Math.ceil((Math.min(190, needed) + 25) * participantCount + 124)));
    }
    const nominal = participantSpreadGeometry(participantWidth);
    // Remember the first legal width. If the bars cannot be separated
    // within the Reader budget, retain that width and the original masks.
    let firstFit;
    function fitsGap(width, gap) {
      firstFit ??= width;
      if (gap < labels.minimumGap + (width === firstFit ? 0 : 2 * barClearance)) return false;
      adjustedForBars = width !== firstFit;
      return true;
    }
    if (headerRowFits(participantWidth, nominal) && timelineLabelsFit(participantWidth, labels, nominal)
      && fitsGap(participantWidth, nominal.gap)) return participantWidth;

    // Check integer candidates within the existing readable budget. A wide
    // timeline label alone must never make a previously fitting header fail.
    for (let candidate = Math.max(participantWidth + 1, Math.ceil(labels.minimumSegmentWidth)); candidate <= readableCanvasWidth; candidate += 1) {
      const geometry = participantSpreadGeometry(candidate);
      if (!headerRowFits(candidate, geometry)) continue;
      if (timelineLabelsFit(candidate, labels, geometry)
        && participantsFit(geometry.width, sublabelMinimumAt(candidate))
        && !participantList.some((participant) => brandTopRailProblem(participant, geometry.width, 8, 'Participant'))
        && fitsGap(candidate, geometry.gap)) return candidate;
    }
    if (firstFit !== undefined) return firstFit;
    // Some rows cannot fit even minimum-size cards at the usual 7px
    // sublabel budget. Grow the type with the canvas, keeping secondary
    // text below the 11px heading size. Notes still need the original
    // budget because they may use 7px text in a narrow lifeline gap.
    if (automaticShowcase && rowWidth(86) > readableCanvasWidth
      && !asArray(sequence.messages).some(message => message.note)) {
      const limit = Math.floor(DESKTOP_READER_DIAGRAM_WIDTH * 10 / MIN_PROJECTED_NODE_TEXT_PX);
      for (let width = 86; rowWidth(width) <= limit; width += 1) {
        const candidate = rowWidth(width);
        const minimum = sublabelMinimumAt(candidate);
        if (participantsFit(width, minimum)
          && participantList.every(p => fittedNodeFontSize(p.label, brandLabelFitWidth(p, width), 11, 8) >= minimum
            && !brandTopRailProblem(p, width, 8, 'Participant'))
          && timelineLabelsFit(candidate, labels, spreadColumnGeometry(candidate, width))) return candidate;
      }
    }
    return participantWidth;
  }
  function wrappedCanvasWidth() {
    // Reserve the widest wrapped row, not a constant card size. Include
    // the brand rail and both pixels reserved by spreadGeometry below.
    const required = participantList.map(node => Math.max(
      8 + Math.ceil(textUnits(node.label) / 3) * 7.8 + 190 - brandLabelFitWidth(node, 190),
      8 + Math.ceil(textUnits(node.sublabel) / 4) * 6.5));
    // Reflow can increase the note font. Keep short notes on one line
    // when the space between lifelines can grow within the same budget.
    for (const { note } of asArray(sequence.messages)) {
      if (!note) continue;
      const gap = noteTextWidth(note, detailSize) + NOTE_ARROW_INSET + NOTE_TEXT_INSET + NOTE_LIFELINE_CLEARANCE;
      const width = Math.ceil(gap - columnGutter);
      if (width <= 190 && rowWidth(width) + 2 <= 1320) required.push(width);
    }
    const target = Math.min(190, Math.ceil(Math.max(150, ...required)));
    return Math.max(920, rowWidth(86) + 2, Math.min(1320, rowWidth(target) + 2));
  }
  const automaticWidth = sequence.meta?.viewBox ? null : wrap ? wrappedCanvasWidth() : automaticCanvasWidth();

  // Notes wrap inside the final column gaps; their wrapped height feeds the
  // automatic height. Authored canvases and fixed columns keep their geometry.
  const canvasWidth = sequence.meta?.viewBox?.[0] ?? automaticWidth;
  const readableSublabelMinimum = sublabelMinimumAt(canvasWidth);
  // Use the Reader's target size in the card when it fits. Otherwise the
  // Reader would enlarge the entire timeline just to lift a small subtitle.
  const readableSublabelPreferred = Math.max(readableSublabelMinimum,
    automaticShowcase ? detailSize : participantTextFit.sublabelPreferred);

  function participantSpreadGeometry(canvasWidth) {
    const capacity = Math.floor(Math.min(190, (canvasWidth - 80 - (participantCount - 1) * columnGutter) / participantCount));
    if (automaticShowcase && canvasWidth > readableCanvasWidth) return spreadColumnGeometry(canvasWidth, capacity);
    const nominal = spreadColumnGeometry(canvasWidth);
    // Preserve every already-fitting row and all authored/fixed geometry. Only
    // a failed primary label opens this bounded use of spare horizontal room.
    if (sequence.meta?.viewBox || columnFit !== 'spread'
      || !participantList.some((participant) => textUnits(participant.label) * 6.8 > nominal.width + 6)) return nominal;
    const required = Math.ceil(Math.max(nominal.width, ...participantList.map((participant) => Math.max(
      textUnits(participant.label) * 6.8 - 6,
      participant.sublabel ? minimumNodeTextWidth(participant.sublabel, sublabelMinimumAt(canvasWidth))
        + nominal.width - availableNodeTextWidth(nominal.width) : 0,
    ))));
    if (required > capacity || participantList.some((participant) => brandTopRailProblem(participant, required, 8, 'Participant'))) return nominal;
    return spreadColumnGeometry(canvasWidth, required);
  }

  const preferredSideMargin = 62;
  const spreadGeometry = wrap ? spreadColumnGeometry(canvasWidth,
    Math.min(190, Math.floor((canvasWidth - 82 - (participantCount - 1) * columnGutter) / participantCount)))
    : participantSpreadGeometry(canvasWidth);
  const participantW = columnFit === 'spread' ? spreadGeometry.width : 86;
  // Narrow feasible frames can reduce the left margin, while ordinary frames
  // keep 62px. Compute card width first so this does not change its sizing rule.
  const sideMargin = columnFit === 'spread'
    ? spreadGeometry.margin
    : preferredSideMargin;
  // Fit the authored width when feasible, preserving a real 16px card gutter.
  // Infeasible frames retain that minimum and fail the capacity check below.
  const colGap = columnFit === 'spread' && participantCount > 1
    ? spreadGeometry.gap
    : 108;
  const leftX = columnFit === 'spread' ? sideMargin + participantW / 2 : sideMargin;

  function participantX(index) {
    return leftX + index * colGap;
  }

  // A note wraps inside one gap between neighbouring lifelines, so it never
  // crosses an unrelated lifeline or activation bar (#676). Every character
  // stays visible, including in image exports: long unbroken text (a URL or
  // path) breaks after its punctuation, otherwise at any character.
  // Notes read at 8.5px, above the reader's 7.5px legibility floor, when every
  // note keeps its original line count or better and still clears the later
  // messages it cleared at 7px in showcase. Otherwise all notes stay at 7px.
  const NOTE_FONT_SIZE = 8.5;
  const NOTE_FALLBACK_FONT_SIZE = 7;
  // Preserve the usual baseline and leading for any note that already fits.
  const NOTE_LINE_HEIGHT = NOTE_FALLBACK_FONT_SIZE + 4;
  const NOTE_BASELINE_OFFSET = 18;
  // Spread columns share one computed gap, but subtracting floating-point column
  // centres can differ in the last digits; such gaps still count as equal.
  const NOTE_GAP_TOLERANCE = 0.5;
  const NOTE_BREAK_AFTER = new Set(['/', '.', '-', '?', '&', '=', '#', '_']);
  const noteSegmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  let noteWordSegmenter;
  const noteLayouts = new Map();

  function noteTextWidth(text, fontSize) {
    return minimumNodeTextWidth(text, fontSize);
  }

  // Break after the last punctuation cluster that leaves a suffix to carry.
  function noteBreakClusterIndex(clusters) {
    for (let index = clusters.length - 1; index > 0; index -= 1) {
      if (NOTE_BREAK_AFTER.has(clusters[index - 1])) return index;
    }
    return clusters.length;
  }

  function wrapNoteText(text, width, fontSize) {
    const original = wrapNoteWords(String(text).match(/\s+|\S+/gu) || [], width, fontSize);
    if (!/\p{Script=Han}/u.test(text)) return original;

    // Space-only tokens can waste half a line before a Chinese phrase. Split Han
    // words, preserving other runs (identifiers, URLs, +4) and closing punctuation.
    noteWordSegmenter ??= new Intl.Segmenter(undefined, { granularity: 'word' });
    const words = [];
    for (const token of String(text).match(/\s+|\p{Script=Han}[\p{Script=Han}\p{Mark}]*|[^\s\p{Script=Han}]+/gu) || []) {
      if (/\p{Script=Han}/u.test(token)) {
        for (const { segment } of noteWordSegmenter.segment(token)) words.push(segment);
      } else if (/^[、。，；：！？）】》」』]+$/u.test(token) && words.length) {
        words[words.length - 1] += token;
      } else {
        words.push(token);
      }
    }
    const compact = wrapNoteWords(words, width, fontSize);
    // Never grow a note or change a same-height wrap merely to rebalance lines.
    return compact.length < original.length ? compact : original;
  }

  function wrapNoteWords(words, width, fontSize) {
    const lines = [];
    let line = '';
    const flush = () => {
      const trimmed = line.trimEnd();
      if (trimmed) lines.push(trimmed);
      line = '';
    };
    for (const word of words) {
      if (/^\s+$/u.test(word)) {
        if (line) line += ' ';
        continue;
      }
      if (noteTextWidth(line + word, fontSize) <= width) {
        line += word;
        continue;
      }
      flush();
      let piece = '';
      const pieceClusters = [];
      for (const { segment } of noteSegmenter.segment(word)) {
        while (piece && noteTextWidth(piece + segment, fontSize) > width) {
          const prefix = pieceClusters.splice(0, noteBreakClusterIndex(pieceClusters)).join('');
          lines.push(prefix);
          piece = piece.slice(prefix.length);
        }
        piece += segment;
        pieceClusters.push(segment);
      }
      line = piece;
    }
    flush();
    return lines;
  }

  // The widest gap the message spans; equal gaps resolve to the left-most one,
  // where a note has always started, so notes keep their original position.
  function noteGapIndex(fromIndex, toIndex) {
    const low = Math.min(fromIndex, toIndex);
    const high = Math.max(fromIndex, toIndex);
    let best = null;
    for (let gap = low; gap < high; gap += 1) {
      const width = participantX(gap + 1) - participantX(gap);
      if (!best || width > best.width + NOTE_GAP_TOLERANCE) best = { gap, width };
    }
    return best?.gap ?? null;
  }

  function noteRect(message, note = noteLayout(message)) {
    return note && { x: note.x, y: note.top, width: note.width, height: note.bottom - note.top };
  }

  function noteGeometry(message) {
    const fromIndex = participantIndexById.get(message.from);
    const toIndex = participantIndexById.get(message.to);
    if (!message.note || typeof message.y !== 'number' || fromIndex === undefined || toIndex === undefined) return null;
    const geometry = messageGeometry(message);
    const gap = geometry.self
      ? (geometry.direction > 0 ? fromIndex : fromIndex - 1)
      : noteGapIndex(fromIndex, toIndex);
    const x = participantX(gap) + NOTE_ARROW_INSET + NOTE_TEXT_INSET;
    const right = gap + 1 < participantCount
      ? participantX(gap + 1) - NOTE_LIFELINE_CLEARANCE
      : canvasWidth - selfMessageLayout.canvasMargin;
    return { x, right, maxWidth: Math.max(1, right - x), rightAligned: geometry.self && geometry.direction < 0 };
  }

  function noteLines(text, maxWidth, fontSize) {
    return noteTextWidth(text, fontSize) <= maxWidth ? [text] : wrapNoteText(text, maxWidth, fontSize);
  }

  function measureNote(message, geometry, fontSize, compact = false) {
    const lines = noteLines(message.note, geometry.maxWidth, fontSize);
    const baseline = routeBottom(message) + (compact ? Math.ceil(fontSize * 1.2) + 4 : NOTE_BASELINE_OFFSET);
    // Chrome's fallback fonts can occupy nearly 12px at 8.5px. Reclaim
    // outer padding, never the space between the lines.
    const lineHeight = compact || wrap ? Math.ceil(fontSize * 1.5) : NOTE_LINE_HEIGHT;
    const lineWidths = lines.map((line) => noteTextWidth(line, fontSize));
    const width = Math.max(...lineWidths);
    return {
      x: geometry.rightAligned ? geometry.right - width : geometry.x,
      textX: geometry.rightAligned ? geometry.right : geometry.x,
      anchor: geometry.rightAligned ? 'end' : null,
      baseline,
      lines,
      lineWidths,
      fontSize,
      width,
      // Include fallback-font ascent in the same bounds used for title clearance.
      top: baseline - fontSize * 1.2,
      compact, lineHeight,
      bottom: baseline + 4 + (lines.length - 1) * lineHeight,
    };
  }

  // A short last line can finish beside the next caption. Only a reflowed
  // note needs a per-line test. Use the same ascent, descent and clearance
  // as for its original enclosing rectangle.
  function noteHits(message, note, rect) {
    if (!rectsOverlap(noteRect(message, note), rect, 2)) return false;
    if (!note.compact) return true;
    return note.lineWidths.some((width, i) => rectsOverlap({
      x: note.anchor ? note.textX - width : note.textX, y: note.top + i * note.lineHeight,
      width,
      height: note.bottom - note.top - (note.lines.length - 1) * note.lineHeight,
    }, rect, 2));
  }

  function noteObstacles(message, note = noteRect(message)) {
    return [
      ['message label', messageLabelBox(message)],
      ['message route', messageRouteBox(message)],
      ['note', note],
    ];
  }

  function simultaneousSelfCalls(first, second) {
    return first !== second && first.y === second.y
      && first.from === first.to && second.from === second.to;
  }

  function simultaneousNotesOverlap(note, other) {
    if (!note || !other) return false;
    // Both loops return at the same y and use the same line advance. Compare
    // corresponding rows so a wide line cannot occupy another row's space.
    return note.lineWidths.some((width, index) => {
      const otherWidth = other.lineWidths[index];
      if (otherWidth === undefined) return false;
      const row = (layout, rowWidth) => ({
        x: layout.anchor === 'end' ? layout.textX - rowWidth : layout.textX,
        y: layout.baseline + index * layout.lineHeight,
        width: rowWidth,
        height: layout.lineHeight,
      });
      return rectsOverlap(row(note, width), row(other, otherWidth), 2);
    });
  }

  function largerNotesLoseClearance(preferred, fallback) {
    const obstacles = asArray(sequence.messages).map((message) => ({
      message,
      preferred: noteObstacles(message, noteRect(message, preferred.get(message) ?? null)),
      fallback: noteObstacles(message, noteRect(message, fallback.get(message) ?? null)),
    }));
    for (const [message, note] of preferred) {
      const larger = noteRect(message, note);
      const smallerNote = fallback.get(message);
      const smaller = noteRect(message, smallerNote);
      for (const other of obstacles) {
        if (simultaneousSelfCalls(message, other.message)) {
          if (simultaneousNotesOverlap(note, preferred.get(other.message))
            && !simultaneousNotesOverlap(smallerNote, fallback.get(other.message))) return true;
          continue;
        }
        if (typeof other.message.y !== 'number' || other.message.y <= message.y) continue;
        if (other.preferred.some(([, rect], index) => {
          const original = other.fallback[index][1];
          return rect && rectsOverlap(larger, rect, 2) && (!original || !rectsOverlap(smaller, original, 2));
        })) return true;
      }
    }
    return false;
  }

  // Choose one size for the whole diagram before calculating its height.
  function selectNoteFontSize() {
    const preferred = new Map();
    const fallback = new Map();
    for (const message of asArray(sequence.messages)) {
      const geometry = noteGeometry(message);
      if (!geometry) continue;
      const larger = measureNote(message, geometry, NOTE_FONT_SIZE);
      const smaller = measureNote(message, geometry, NOTE_FALLBACK_FONT_SIZE);
      if (larger.lines.length > smaller.lines.length) return NOTE_FALLBACK_FONT_SIZE;
      preferred.set(message, larger);
      fallback.set(message, smaller);
    }
    if (readableMessages && preferred.size && largerNotesLoseClearance(preferred, fallback)) {
      return NOTE_FALLBACK_FONT_SIZE;
    }
    return NOTE_FONT_SIZE;
  }

  const participantLines = new Map(participantList.map(node => {
    const width = brandLabelFitWidth(node, participantW);
    const title = wrap ? identifierLines(node.label, Math.floor((width - 8) / 7.8)) : [node.label];
    const detail = wrap ? identifierLines(node.sublabel, Math.floor((participantW - 8) / 6.5), 4) : [node.sublabel];
    return [node.id, { title, detail }];
  }));
  const participantHeight = wrap ? Math.max(60, ...[...participantLines.values()].map(
    p => 36 + p.title.length * 18 + p.detail.length * 16)) : 60;
  if (reflow) {
    sequence = reflowTimeline(sequence, 82 + participantHeight + (sequence.segments?.length ? 28 : 0), message => {
      const gap = noteGeometry(message);
      return { above: 20 + extraHeight(message), below: gap ? measureNote(message, gap, detailSize).bottom - message.y : routeBottom(message) - message.y + 6 };
    });
  }
  const messageList = asArray(sequence.messages);
  const hasSelfMessages = messageList.some(message => message.from === message.to);
  function activationRect(activation) {
    const index = participantIndexById.get(activation.participant);
    if (index === undefined) return;
    return {
      x: participantX(index) - activationHalfWidth, y: activation.from,
      width: 2 * activationHalfWidth, height: activation.to - activation.from,
    };
  }
  const activationBars = asArray(sequence.activations).map(activationRect).filter(Boolean);
  const noteFontSize = wrap ? detailSize : selectNoteFontSize();

  function noteLayout(message) {
    if (noteLayouts.has(message)) return noteLayouts.get(message);
    const geometry = noteGeometry(message);
    let result = geometry ? measureNote(message, geometry, noteFontSize) : null;
    // Only reposition a multiline note that reaches a later arrow or caption.
    // The spare left inset gives the text the same lifeline clearance on both
    // sides. Keep its font, its own gap and every authored timeline position.
    // Opposite loops compare matching rows. Keep their shared baseline and advance.
    if (result && readableMessages && result.lines.length > 1
      && !messageList.some(other => other.note && simultaneousSelfCalls(message, other))) {
      const crowded = note => asArray(sequence.messages).some(other => other.y > message.y && other.y < note.bottom + 22
        && noteObstacles(other, null).some(([, box]) => box && noteHits(message, note, box)));
      if (crowded(result)) {
        const extra = NOTE_ARROW_INSET + NOTE_TEXT_INSET - NOTE_LIFELINE_CLEARANCE;
        const expanded = { ...geometry, x: geometry.x - extra, maxWidth: geometry.maxWidth + extra };
        const compact = measureNote(message, expanded, noteFontSize, true);
        if (!crowded(compact)) result = compact;
      }
    }
    noteLayouts.set(message, result);
    return result;
  }

  function messageBottom(message) {
    return message.note ? noteLayout(message)?.bottom ?? routeBottom(message) + 22 : routeBottom(message) + 6;
  }

  const contentBottom = Math.max(
    0,
    ...asArray(sequence.messages).map(messageBottom),
    ...asArray(sequence.activations).filter(({ participant, from, to }) => participantIndexById.has(participant) && to > from)
      .map(({ to }) => to),
    ...asArray(sequence.segments).map((segment) => segment.to),
  );
  const explicitLegend = sequence.meta?.legend !== undefined;
  const legendWidth = canvasWidth - 80;
  const footprint = legendFootprint(legendEntries, { width: legendWidth });
  const legendSpace = legendEntries.length ? LEGEND_CONTENT_GAP + LEGEND_BLOCK_HEIGHT + footprint.extraHeight : 0;
  const legendRequiredHeight = bottom => legendSpace ? Math.ceil(bottom + legendSpace) : 0;
  const legendHeight = legendRequiredHeight(contentBottom);

  // A renderer-sized canvas grows to keep the legend clear of late messages and
  // shrinks when the timeline is short. Keep a readable minimum band (lifelineTop
  // 142 + 120px timeline + 65px footer = 327); honor authored canvases below.
  const SEQUENCE_MIN_AUTO_HEIGHT = 267 + participantHeight;
  // Timeline clearance is independent of legend visibility. Messages need 18px
  // before the lifeline bottom; notes, activations and frames need their footer.
  const timelineRequiredHeight = Math.max(contentBottom + 65,
    ...asArray(sequence.messages).map((message) => routeBottom(message) + 18 + 65));
  const automaticHeight = Math.max(SEQUENCE_MIN_AUTO_HEIGHT, timelineRequiredHeight, legendHeight);
  const viewBox = sequence.meta?.viewBox || [automaticWidth, automaticHeight];
  // The timeline scales with viewBox height: a taller viewBox gains message room,
  // a shorter one shrinks the readable band (validated below) instead of clipping.

  // Showcase is the fast-authoring default; standard retains legacy label geometry.
  const messageFontSize = readableMessages ? 11 : 9;
  const layout = {
    topY: 72,
    participantW,
    // Center one/two-line text blocks while clearing the corner sigil/brand marks.
    // Literal labels retain their fitted font size and full authored wording.
    participantH: participantHeight,
    participantLabelY: 29,
    participantSingleLabelY: 34,
    participantSublabelY: automaticShowcase ? 45 : 43,
    lifelineTop: 82 + participantHeight,
    lifelineBottom: viewBox[1] - 65,
    legendY: viewBox[1] - 54,
    leftX,
    colGap,
  };
  const noteFloor = layout.lifelineBottom + 20;

  function legendOverflowsVertically(bottom) {
    if (!legendEntries.length) return false;
    // An oversized label prevents measurement at any y. Still reserve its rows.
    if (footprint.minWidth > legendWidth) return legendRequiredHeight(bottom) > viewBox[1];
    return !measureLegend(legendEntries, legendLayout('hide', bottom));
  }

  function crowdsLegendFurther(bottom) {
    // Unchanged rows and frames may already exceed the authored canvas.
    return bottom > contentBottom && (readableMessages || explicitLegend) && legendOverflowsVertically(bottom);
  }

  const participantBoxWidthNote = automaticWidth
    ? `participant boxes are ${participantW}px: the automatic ${viewBox[0]}px canvas cannot widen further without its 7px sublabels falling below the desktop reading minimum, so keep meta.viewBox omitted`
    : columnFit === 'spread'
      ? `participant boxes are ${participantW}px for this viewBox width and ${participantCount} participants`
      : `participant boxes are a fixed ${participantW}px unless meta.column_fit is "spread"`;

  const arrowClass = {
    ...arrowClassMap,
    return: ['a-default', 'arrowhead']
  };

  const participants = new Map(asArray(sequence.participants).map((participant, index) => [
    participant.id,
    {
      ...participant,
      index,
      cx: participantX(index),
      x: participantX(index) - layout.participantW / 2,
      y: layout.topY,
      width: layout.participantW,
      height: layout.participantH,
      cy: layout.topY + layout.participantH / 2
    }
  ]));

  function messageGeometry(message) {
    const fromIndex = participantIndexById.get(message.from);
    const toIndex = participantIndexById.get(message.to);
    if (fromIndex === undefined || toIndex === undefined || typeof message.y !== 'number') return null;
    const from = participantX(fromIndex);
    const to = participantX(toIndex);
    if (message.from === message.to) return selfMessageGeometry(message, from, fromIndex);
    const direction = to > from ? 1 : -1;
    const start = from + direction * 7;
    const end = to - direction * 7;
    return { self: false, start, end, center: (start + end) / 2,
      points: [[start, message.y], [end, message.y]] };
  }

  function routeBottom(message) {
    return message.y + (message.from === message.to ? selfMessageLayout.height : 0);
  }

  function messageArrowYs(message) {
    return message.from === message.to ? [message.y, routeBottom(message)] : [message.y];
  }

  let sortedArrowYs;
  function clearMessageEdge(message, edge, border) {
    const { above, value } = clearSegmentEdge(message.y, edge, border, routeBottom(message));
    if (!discoverFixes || !hasSelfMessages) return { above, value };
    // Return legs can interleave with later starts. Walk once in the repair
    // direction, then let segmentEdgeFitsAt verify the final phase membership.
    sortedArrowYs ??= messageList.flatMap(messageArrowYs).filter(Number.isFinite).sort((a, b) => a - b);
    const step = above ? 1 : -1;
    let candidate = value;
    for (let i = above ? 0 : sortedArrowYs.length - 1; i >= 0 && i < sortedArrowYs.length; i += step) {
      const arrow = sortedArrowYs[i];
      if (phaseBorderCrowdsArrow(candidate, arrow)) candidate = arrow + step * SEGMENT_CLEARANCE;
    }
    return { above, value: candidate };
  }

  // A repair may reunite a loop, but must not introduce a new split.
  function splitsLoop(message, edge, border) {
    return message.from === message.to && messageBeforeEdge(message.y, edge, border)
      && !messageBeforeEdge(routeBottom(message), edge, border);
  }

  function phaseBorderCrowdsArrow(border, arrowY) {
    // Compare the same bounds that repair uses, including fractional coordinates.
    return border > arrowY - SEGMENT_CLEARANCE && border < arrowY + SEGMENT_CLEARANCE;
  }

  function messageMaximumY(message) {
    return layout.lifelineBottom - (message.from === message.to ? selfMessageLayout.height + 4 : 18);
  }

  function messageSpan(message) {
    const geometry = messageGeometry(message);
    if (geometry?.self) return [Math.min(geometry.start, geometry.outer), Math.max(geometry.start, geometry.outer)];
    const from = participantX(participantIndexById.get(message.from));
    const to = participantX(participantIndexById.get(message.to));
    return [Math.min(from, to), Math.max(from, to)];
  }

  function messageLabelBox(message, relationIndex = null) {
    const geometry = messageGeometry(message);
    if (!geometry) return null;
    const width = messageLabelWidth(message);
    const box = {
      relation: message,
      relationIndex,
      label: message.label,
      x: geometry.center - width / 2,
      y: maskTop(message),
      width,
      height: messageLabelHeight + extraHeight(message),
    };
    if (!avoidBars || geometry.self) return box;

    // Keep the centre on the arrow. Prefer the nearest clear side of a bar,
    // including its opening call unless an already active bar takes priority.
    const active = activationBars.filter(bar => spansMask(message, bar.y, bar.y + bar.height));
    const hits = (x, bar) => x < bar.x + bar.width && x + width > bar.x;
    const blockers = active.some(bar => hits(box.x, bar))
      ? active : [...active, ...activationBars.filter(bar => bar.y === message.y)];
    if (!blockers.some(bar => hits(box.x, bar))) return box;
    const slots = blockers.flatMap(bar => [bar.x - barClearance - width, bar.x + bar.width + barClearance]);
    slots.sort((a, b) => Math.abs(a - box.x) - Math.abs(b - box.x));
    for (const x of slots) {
      const center = x + width / 2;
      if (x < 0 || x + width > canvasWidth || center < Math.min(geometry.start, geometry.end)
          || center > Math.max(geometry.start, geometry.end)) continue;
      if (blockers.some(bar => hits(x, bar))) continue;
      adjustedForBars = true;
      return { ...box, x };
    }
    return box;
  }

  function messageRouteBox(message) {
    const geometry = messageGeometry(message);
    if (!geometry) return null;
    const xs = geometry.points.map(([x]) => x);
    return {
      x: Math.min(...xs) - (geometry.self ? 2 : 0),
      y: message.y - 2,
      width: Math.max(...xs) - Math.min(...xs) + (geometry.self ? 4 : 0),
      height: routeBottom(message) - message.y + 4,
    };
  }

  const headerOccupants = [...participants.entries()].map(([id, rect]) => ({
    kind: 'participant header', path: `/participants/${rect.index}`, rect, participant: participantList[rect.index].label ?? id,
  }));
  const headers = headerOccupants.map(({ rect }) => rect);

  function segmentLabelScene(messages) {
    const occupants = messages.flatMap((message, messageIndex) => [
      { kind: 'message label', path: `/messages/${messageIndex}/label`, message, rect: messageLabelBox(message) },
      { kind: 'message route', path: `/messages/${messageIndex}/y`, message, rect: messageRouteBox(message) },
      { kind: 'note', path: `/messages/${messageIndex}/note`, message, rect: noteRect(message) },
    ]).filter((occupant) => occupant.rect);
    return frameScene(occupants, segments);
  }

  function frameScene(occupants, frames) {
    const scene = { occupants, frames, placements: new WeakMap() };
    // Resolve message-driven moves before adjusting adjacent titles.
    for (const frame of frames) {
      scene.placements.set(frame, placeLegacySegmentLabel(frame, frame, scene));
    }
    // Let later phases vacate the strip above them before earlier phases
    // try to use it. Keep the authored frame order for drawing.
    for (const frame of [...frames].sort((a, b) => b.from - a.from)) {
      scene.placements.set(frame, placeSegmentLabel(frame, frame, scene));
    }
    return scene;
  }

  const segments = asArray(sequence.segments);

  function segmentLabelPlacement(segment, label) {
    if (!isChangeMarked(segment)) return { label, rects: [label] };
    const frame = { x: 48, y: segment.from, width: viewBox[0] - 96, height: segment.to - segment.from };
    const badgePos = frameChangeBadgePos(label, {
      maxRight: frame.x + frame.width - 8,
      fallback: nodeChangeBadgePos(frame, { rx: 10 }),
    });
    // The node-sized mask in renderChangeBadge is centred on this point.
    const badge = { x: badgePos.x - 9, y: badgePos.y - 6.5, width: 18, height: 13 };
    return { label, badgePos, badge, rects: [label, badge] };
  }

  const segmentLabelOverlaps = (placement, rect, gap) => placement.rects.some(box => rectsOverlap(box, rect, gap));

  const behindHeaders = label => layout.topY + layout.participantH - label.y > label.height / 2;
  const mostlyInFrame = (label, frame) =>
    Math.min(label.y + label.height, frame.to) - Math.max(label.y, frame.from) > label.height / 2;
  const originalScene = segments.length ? segmentLabelScene(asArray(sequence.messages)) : null;

  function nominalSegmentLabel(segment) {
    return segmentLabelPlacement(segment, { x: 56, y: segment.from - 22, width: segmentLabelWidth(segment), height: 18 });
  }

  function titleObstacles(scene, sourceSegment, placementFor = other => segmentLabelBox(other, scene)) {
    return [
      ...scene.occupants.map(({ rect }) => rect),
      ...headers,
      ...scene.frames.filter(other => other !== sourceSegment).flatMap(other => placementFor(other).rects),
    ];
  }

  function placeLegacySegmentLabel(segment, sourceSegment, scene) {
    let placement = nominalSegmentLabel(segment);
    for (let attempt = 0; attempt < 4; attempt += 1) {
      if (!scene.occupants.some(({ rect }) => segmentLabelOverlaps(placement, rect, 2))) break;
      placement = segmentLabelPlacement(segment, { ...placement.label, y: placement.label.y - 22 });
    }
    const { label } = placement;
    const climbedIntoFrame = label.y < segment.from - 22
      && scene.frames.some(other => other !== sourceSegment && mostlyInFrame(label, other));
    if (!behindHeaders(label) && !climbedIntoFrame) return placement;
    // The first pass reserves nominal title strips while resolving upward moves.
    return placeInsideSegment(segment, placement, titleObstacles(scene, sourceSegment, nominalSegmentLabel));
  }

  function* interiorTitleSlots(segment, fallback) {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const inside = { ...fallback.label, y: segment.from + 4 + attempt * 22 };
      if (inside.y + inside.height > segment.to - 2) break;
      if (!behindHeaders(inside)) yield segmentLabelPlacement(segment, inside);
    }
  }

  function placeInsideSegment(segment, fallback, obstacles, scene = null) {
    const blocked = [];
    for (const candidate of interiorTitleSlots(segment, fallback)) {
      if (!obstacles.some(rect => segmentLabelOverlaps(candidate, rect, 2))) return candidate;
      if (scene) blocked.push(candidate);
    }
    if (!blocked.length) return fallback;
    const safeTitle = (frame, placement) =>
      !activationBars.some(rect => segmentLabelOverlaps(placement, rect, 2))
      && !scene.frames.some(child => child.from > frame.from && child.to < frame.to
        && mostlyInFrame(placement.label, child));
    // Exhaust free slots first. Only move an overlapping phase's interior
    // title if both placements fit with every other reservation intact.
    for (const candidate of blocked) {
      const conflicts = obstacles.filter(rect => segmentLabelOverlaps(candidate, rect, 2));
      const other = scene.frames.find(frame => {
        if (frame === segment || frame.from < segment.from || frame.from >= segment.to) return false;
        const placement = segmentLabelBox(frame, scene);
        return placement.label.y >= frame.from && conflicts.every(rect => placement.rects.includes(rect));
      });
      if (!other) continue;
      const reserved = segmentLabelBox(other, scene);
      const remaining = titleObstacles(scene, other,
        frame => frame === segment ? candidate : segmentLabelBox(frame, scene));
      const slots = [...interiorTitleSlots(other, reserved)].filter(slot =>
        !remaining.some(rect => segmentLabelOverlaps(slot, rect, 2)));
      if (!slots.length) continue;
      const moved = slots.find(slot => safeTitle(other, slot));
      if (moved && safeTitle(segment, candidate)) {
        scene.placements.set(other, moved);
        return candidate;
      }
      // If the swap would hide a bar or misidentify a phase, share the
      // strip horizontally without displacing the other title.
      if (safeTitle(other, reserved)) {
        const shifted = clearHorizontalSlot(segment, candidate.label, obstacles);
        if (shifted && safeTitle(segment, shifted)) return shifted;
      }
    }
    return fallback;
  }

  function segmentLabelBox(segment, scene = originalScene) {
    return scene.placements.get(segment);
  }

  function placeSegmentLabel(segment, sourceSegment, scene = originalScene) {
    const legacy = sourceSegment === segment ? segmentLabelBox(segment, scene)
      : placeLegacySegmentLabel(segment, sourceSegment, scene);
    const { label } = legacy;
    // A nominal title can name the preceding phase across a narrow gap.
    // Overlapping frames alone don't qualify a nested title for this move.
    if (label.y === segment.from - 22 && scene.frames.some(other => other !== sourceSegment
      && other.to <= segment.from && mostlyInFrame(label, other))) {
      // Probing a proposed start must not move titles in the original scene.
      return placeInsideSegment(segment, legacy, titleObstacles(scene, sourceSegment),
        segment === sourceSegment ? scene : null);
    }
    const coveredHeaders = headers.filter(header => segmentLabelOverlaps(legacy, header, 0));
    if (!coveredHeaders.length || label.y + label.height > segment.from) return legacy;

    const others = scene.frames.filter((other) => other !== sourceSegment);
    // Only the unique first, non-overlapping phase gets this local adjustment.
    // Nested phases keep their authored bounds and the existing title policy.
    if (others.some((other) => other.from <= segment.from
      || (other.from < segment.to && other.to > segment.from))) return legacy;

    const candidate = { ...label, y: Math.max(...coveredHeaders.map((header) => header.y + header.height)) + 2 };
    const bottom = candidate.y + candidate.height;
    // The badge must still touch its own top border, before the first message;
    // moving it deep into the phase would name the wrong part of the timeline.
    if (candidate.y > segment.from || bottom < segment.from || bottom > segment.to - 2) return legacy;

    const obstacles = titleObstacles(scene, sourceSegment);
    const placement = segmentLabelPlacement(segment, candidate);
    if (!obstacles.some(rect => segmentLabelOverlaps(placement, rect, 2))) return placement;

    return clearHorizontalSlot(segment, candidate, obstacles) ?? legacy;
  }

  function clearHorizontalSlot(segment, candidate, obstacles) {
    const fallbackObstacles = [...obstacles, ...activationBars];
    // Every free interval on this strip starts at the left frame inset or just
    // beyond an obstacle. Scan those finite boundaries instead of pixel steps.
    const boundaries = [...new Set([
      candidate.x,
      ...fallbackObstacles
        .filter((rect) => candidate.y < rect.y + rect.height + 2
          && rect.y < candidate.y + candidate.height + 2)
        .map((rect) => rect.x + rect.width + 2),
    ])].filter((x) => x >= candidate.x && x + candidate.width <= viewBox[0] - 48)
      .sort((a, b) => a - b);
    for (const x of boundaries) {
      const shifted = segmentLabelPlacement(segment, { ...candidate, x });
      if (!fallbackObstacles.some(rect => segmentLabelOverlaps(shifted, rect, 2))) return shifted;
    }
  }

  // Whether moving one message to `y` keeps it readable: inside the timeline,
  // 28px from messages sharing its horizontal span, and clear of every other
  // label, route and note. Used to offer only repairs that hold.
  function messageFitsAt(messageIndex, y) {
    const messages = asArray(sequence.messages);
    // Single-message advice bypasses the schedule verifier, so it cannot make
    // an already inverted sequence usable.
    if (messages.some((message, index) => index > 0 && message.y < messages[index - 1].y)) return false;
    if (y < layout.lifelineTop + 18) return false;
    const message = messages[messageIndex];
    const simultaneous = messages.filter(other => sameScheduleTime(message, other));
    if (simultaneous.length > 1) {
      // Colliding arrows can be separate rows even at the same authored y.
      if (simultaneous.some(other => !messageGeometry(other))) return false;
      const rows = groupScheduleRows(simultaneous, canShareScheduleRow);
      if (!rows?.some(row => row.length === 1 && simultaneous[row[0]] === message)) return false;
    }
    const moved = { ...message, y };
    if (Array.isArray(sequence.meta?.viewBox)) {
      if (y > messageMaximumY(message) || ((readableMessages || message.from === message.to) && noteLayout(moved)?.bottom > noteFloor)) return false;
      if (crowdsLegendFurther(messageBottom(moved))) return false;
    }
    const movedNote = noteRect(moved);
    if (!preservesMessageRegions(sequence, message, moved, noteRect(message), movedNote)) return false;
    const [left, right] = messageSpan(moved);
    const movedRects = [messageLabelBox(moved), messageRouteBox(moved), movedNote].filter(Boolean);
    for (const segment of segments) {
      for (const edge of ['from', 'to']) {
        const border = segment[edge];
        if (messageArrowYs(moved).some(arrow => phaseBorderCrowdsArrow(border, arrow))) return false;
        if (splitsLoop(moved, edge, border) && !splitsLoop(message, edge, border)) return false;
      }
    }
    for (const [otherIndex, other] of messages.entries()) {
      if (otherIndex === messageIndex || !Number.isFinite(other.y)) continue;
      // The input is ordered, so declaration order also breaks ties between rows.
      if (otherIndex < messageIndex ? y <= other.y : y >= other.y) return false;
      const [otherLeft, otherRight] = messageSpan(other);
      const separation = y >= other.y ? y - routeBottom(other) : other.y - routeBottom(moved);
      if (separation < 28 && left < otherRight && otherLeft < right) return false;
      const otherRects = [messageLabelBox(other), messageRouteBox(other), noteRect(other)].filter(Boolean);
      if (movedRects.some(rect => otherRects.some(otherRect => rectsOverlap(rect, otherRect, 2)))) return false;
    }
    if (!segments.length) return true;

    const candidate = messages.map((other, i) => i === messageIndex ? moved : other);
    return segmentTitlesFit(segmentLabelScene(candidate), movedRects);
  }

  function segmentEdgeFitsAt(index, edge, value) {
    const segment = segments[index];
    const moved = { ...segment, [edge]: value };
    if (moved.from < layout.topY || moved.from >= moved.to) return false;
    if (edge === 'to' && Array.isArray(sequence.meta?.viewBox)
      && (moved.to > noteFloor || crowdsLegendFurther(moved.to))) return false;
    // Keep the same boundary order as mapScheduleBoundaries. Shared edges move together.
    if ([...segments, ...asArray(sequence.activations)].some(other => other !== segment && [other.from, other.to].some(boundary =>
      Number.isFinite(boundary) && Math.sign(segment[edge] - boundary) !== Math.sign(value - boundary)))) return false;
    const messages = asArray(sequence.messages);
    for (const message of messages) {
      if (messageArrowYs(message).some(y => phaseBorderCrowdsArrow(value, y))) return false;
      if (regionOrder(segment, message.y) !== regionOrder(moved, message.y)) return false;
      if (splitsLoop(message, edge, value) && !splitsLoop(message, edge, segment[edge])) return false;
      const note = noteRect(message);
      if (!note) continue;
      if (!preservesNoteSide(note, segment[edge], note, value)) return false;
      // A border inside the reserved padding may still clear the rendered text.
      // Match collectSequenceNoteBorders and textBox for this stationary note.
      if (edge === 'to' && message.y >= segment.from) {
        const { baseline, lines, fontSize, lineHeight } = noteLayout(message);
        const bottom = baseline + (lines.length - 1) * lineHeight + fontSize * 0.25;
        const crosses = y => message.y < y && baseline - fontSize < y && bottom > y + 0.5;
        if (crosses(value) && !crosses(segment.to)) return false;
      }
    }
    // Either edge can change an inside title slot, including a neighbour's.
    const frames = segments.map((frame, i) => i === index ? moved : frame);
    return segmentTitlesFit(frameScene(originalScene.occupants, frames));
  }

  function hitsNewHeader(index, placement) {
    const original = segmentLabelBox(segments[index]);
    return placement.rects.some((box, i) => headers.some(header =>
      rectsOverlap(box, header, 0) && !rectsOverlap(original.rects[i], header, 0)));
  }

  function segmentTitlesFit(scene, movedRects = []) {
    for (const [index, segment] of scene.frames.entries()) {
      const placement = segmentLabelBox(segment, scene);
      const original = segmentLabelBox(segments[index], originalScene);
      if (placement.rects.every((rect, i) => rect.x === original.rects[i].x && rect.y === original.rects[i].y)) {
        if (movedRects.some(rect => segmentLabelOverlaps(placement, rect, 2))) return false;
        continue;
      }
      // Check both earlier and later titles whenever this edit displaced one.
      if (placement.rects.some(rect => rect.x + rect.width > viewBox[0] - 48)) return false;
      if (hitsNewHeader(index, placement) || segmentLabelBlocker(placement, scene)) return false;
      if (scene.frames.some(other => other !== segment
        && segmentLabelBox(other, scene).rects.some(rect => segmentLabelOverlaps(placement, rect, 0)))) return false;
    }
    return true;
  }

  // The first occupant the segment label (or in standard, only its change pill)
  // still covers after its upward steps.
  function segmentLabelBlocker(placement, scene = originalScene) {
    const boxes = readableMessages ? placement.rects : (placement.badge ? [placement.badge] : []);
    if (!boxes.length) return null;
    const hits = (rect, gap) => boxes.some(box => rectsOverlap(box, rect, gap));
    return scene.occupants.find(({ rect }) => hits(rect, 2))
      ?? (placement.badge && headerOccupants.find(({ rect }) => rectsOverlap(placement.badge, rect, 0)))
      ?? null;
  }

  const compositionFrames = asArray(sequence.segments).map((segment, index) => ({
    id: index,
    label: segment.label,
    kind: 'segment',
    x: 48,
    y: segment.from,
    width: viewBox[0] - 96,
    height: segment.to - segment.from,
    radius: 10,
  }));

  function messagePath(message) {
    const geometry = messageGeometry(message);
    if (geometry?.self) return { points: geometry.points };
    return {
      points: participants.has(message.from) && participants.has(message.to)
        ? [[participants.get(message.from).cx, message.y], [participants.get(message.to).cx, message.y]]
        : []
    };
  }

  function validateSequence() {
    const problems = [];
    const diagnostics = [];
    const report = (problem, detail) => {
      problems.push(problem);
      const entry = { severity: 'error', message: problem, ...detail };
      diagnostics.push(entry);
      return entry;
    };
    const reportHeight = message => report(message, {
      code: 'sequence/timeline-height',
      subject: { diagramType: 'sequence', path: '/meta/viewBox' },
    });
    if (participants.size !== participantList.length) {
      for (const detail of duplicateDeclarationDiagnostics('sequence', 'participants', participantList, () => 'Participant ids must be unique.')) {
        report(detail.message, detail);
      }
    }

    if (layout.lifelineBottom - layout.lifelineTop < 120) {
      problems.push(`viewBox height ${viewBox[1]} leaves under 120px of timeline — set meta.viewBox[1] to at least ${layout.lifelineTop + 120 + 65}.`);
    }

    for (const participant of participants.values()) {
      const participantIndex = asArray(sequence.participants).findIndex((entry) => entry.id === participant.id);
      const participantProblem = (field, message, evidence, supportedFixes) => {
        problems.push(message);
        diagnostics.push({
          code: `sequence/participant-${field}-overflow`, severity: 'error', message,
          subject: { diagramType: 'sequence', nodeId: participant.id, path: `/participants/${participantIndex}/${field}` },
          evidence: { viewBoxWidth: viewBox[0], participantWidth: layout.participantW, ...evidence },
          supportedFixes,
        });
      };
      const { title, detail } = participantLines.get(participant.id);
      const estLabelW = Math.max(...title.map(textUnits)) * (wrap ? 7.8 : 6.8);
      if (estLabelW > layout.participantW + 6) {
        const message = automaticWidth
          ? `Label "${participant.label}" (~${Math.round(estLabelW)}px) is wider than component "${participant.id}" — shorten it to at most ${Math.floor((layout.participantW + 6) / 6.8)} text units (CJK counts 2; ${participantBoxWidthNote}).`
          : `Label "${participant.label}" (~${Math.round(estLabelW)}px) is wider than component "${participant.id}" (${layout.participantW}px) — shorten the label or widen the participant box.`;
        participantProblem('label', message, { text: participant.label, requiredWidth: estLabelW, availableWidth: layout.participantW + 6 },
          ['shorten the participant label while preserving its role', ...(columnFit === 'fixed' ? ['set meta.column_fit to "spread" if fixed coordinates are not required'] : [])]);
      }
      const brandRailProblem = title.map(label => brandTopRailProblem({ ...participant, label },
        layout.participantW, wrap ? 12 : 8, 'Participant')).find(Boolean);
      if (brandRailProblem) problems.push(brandRailProblem);
      // Measure the longest rendered line at its actual minimum font.
      if (participant.sublabel) {
        const availableTextW = availableNodeTextWidth(layout.participantW);
        const minimumW = Math.max(...detail.map(line => minimumNodeTextWidth(line, wrap ? detailSize : readableSublabelMinimum)));
        if (minimumW > availableTextW) {
          const minimumDescription = automaticShowcase
            ? `${readableSublabelMinimum}px minimum that stays readable on this ${viewBox[0]}px canvas`
            : `${readableSublabelMinimum}px legible minimum`;
          const message = `Sublabel "${participant.sublabel}" needs ~${Math.ceil(minimumW)}px at the ${minimumDescription}, but participant "${participant.id}" provides ${availableTextW}px — shorten the sublabel (${participantBoxWidthNote}).`;
          participantProblem('sublabel', message, { text: participant.sublabel, requiredWidth: minimumW, availableWidth: availableTextW, minimumFontPx: readableSublabelMinimum },
            ['shorten the participant sublabel while preserving its role or protocol; move supplementary detail into a card', ...(columnFit === 'fixed' ? ['set meta.column_fit to "spread" if fixed coordinates are not required'] : [])]);
        }
      }
    }

    for (const [messageIndex, message] of messageList.entries()) {
      for (const [field, endpoint] of [['from', 'source'], ['to', 'target']]) {
        if (participants.has(message[field])) continue;
        const problem = `Message "${message.label}" references unknown ${endpoint} "${message[field]}".`;
        diagnostics.push({
          code: 'sequence/unknown-endpoint', severity: 'error', message: problem,
          subject: {
            diagramType: 'sequence',
            message: message.label ?? null,
            path: `/messages/${messageIndex}/${field}`,
            from: message.from,
            to: message.to,
          },
          evidence: { endpoint, unknownNodeId: message[field] },
        });
        problems.push(problem);
      }
      if (typeof message.y !== 'number') problems.push(`Message "${message.label}" must provide a numeric y.`);
      const maximumY = messageMaximumY(message);
      if (message.y < layout.lifelineTop + 18 || message.y > maximumY) {
        const problem = `Message "${message.label}" sits outside the readable timeline — keep y between ${layout.lifelineTop + 18} and ${maximumY}${message.from === message.to ? ' so its self-call loop stays inside the lifeline' : ''}.`;
        if (message.from === message.to) {
          if (message.y > maximumY) exceedsTimelineHeight = true;
          const requiredHeight = Math.ceil(Math.max(routeBottom(message) + 69,
            (noteLayout(message)?.bottom ?? 0) + 45, legendHeight));
          report(problem, {
            code: 'sequence/self-message-timeline',
            subject: { diagramType: 'sequence', path: `/messages/${messageIndex}/y`, from: message.from, to: message.to },
            evidence: { y: message.y, minimumY: layout.lifelineTop + 18, maximumY, loopHeight: selfMessageLayout.height,
              ...(message.y > maximumY ? { requiredViewBoxHeight: requiredHeight } : {}) },
            supportedFixes: message.y > maximumY && discoverFixes ? [`set /meta/viewBox/1 to ${requiredHeight}`] : [],
          });
        } else if (message.y > maximumY) {
          exceedsTimelineHeight = true;
          reportHeight(problem);
        } else problems.push(problem);
      }
      if (participants.has(message.from) && participants.has(message.to)) {
        if (message.from === message.to) {
          const geometry = messageGeometry(message);
          if (!geometry) continue;
          const index = participantIndexById.get(message.from);
          const neighbour = participantList[index + geometry.direction];
          const boundary = selfMessageBoundary(
            neighbour ? participants.get(neighbour.id).cx : null, geometry.direction, viewBox[0]);
          if (geometry.direction * (geometry.outer - boundary) > 0.0001) {
            const problem = `Self-message "${message.label}" does not fit beside participant "${message.from}" — increase meta.viewBox[0], use meta.column_fit "spread", or shorten the label while preserving its meaning.`;
            problems.push(problem);
            diagnostics.push({
              code: 'sequence/self-message-space', severity: 'error', message: problem,
              subject: { diagramType: 'sequence', path: `/messages/${messageIndex}/label`, from: message.from, to: message.to },
              evidence: { outerX: geometry.outer, boundaryX: boundary, direction: geometry.direction, labelWidth: messageLabelWidth(message) },
              supportedFixes: [],
            });
          }
        } else {
          const distance = Math.abs(participants.get(message.to).cx - participants.get(message.from).cx);
          if (distance < 60) problems.push(`Message "${message.label}" spans ${Math.round(distance)}px (minimum 60px) — give its participants more column distance.`);
        }
      }
    }

    // Participant headers are opaque nodes. Lifelines, activation bars, and
    // segment bands remain intentional pass-through geometry and are excluded.
    problems.push(...cleanFlowProblems({
      relations: sequence.messages,
      obstacles: participants.values(),
      pathFor: messagePath,
      diagramType: 'sequence',
      relationCollection: 'messages',
      obstacleKind: 'participant header',
      clearance: 0,
      routeHint: 'move the message y below the participant headers or reorder participants'
    }));
    problems.push(...cleanCrossingProblems({
      relations: sequence.messages,
      endpointIds: new Set(participants.keys()),
      pathFor: messagePath,
      diagramType: 'sequence',
      relationCollection: 'messages',
      profile: qualityProfile,
      routeHint: 'separate the message y values; lifeline crossings remain allowed'
    }));
    problems.push(...cleanAmbiguousCorridorProblems({
      relations: sequence.messages,
      endpointIds: new Set(participants.keys()),
      pathFor: messagePath,
      diagramType: 'sequence',
      relationCollection: 'messages',
      profile: qualityProfile,
      routeHint: 'separate the message y values so unrelated messages do not visually merge'
    }));
    problems.push(...cleanBorderRunProblems({
      relations: sequence.messages,
      endpointIds: new Set(participants.keys()),
      frames: compositionFrames,
      pathFor: messagePath,
      diagramType: 'sequence',
      relationCollection: 'messages',
      profile: qualityProfile,
      routeHint: 'move the message y so it crosses a segment boundary perpendicularly or stays clearly inside the segment'
    }));
    problems.push(...cleanRouteRhythmProblems({
      relations: sequence.messages,
      endpointIds: new Set(participants.keys()),
      pathFor: messagePath,
      diagramType: 'sequence',
      relationCollection: 'messages',
      profile: qualityProfile,
      routeHint: 'increase participant spacing or simplify message routing so every turn has room to read'
    }));

    // Vertical crowding only matters when the arrows share horizontal space;
    // disjoint arrows may legitimately run in parallel rows.
    const placed = messageList.flatMap((message, index) => {
      if (!messageGeometry(message)) return [];
      const [left, right] = messageSpan(message);
      return [{ message, index, left, right, bottom: routeBottom(message) }];
    }).sort((a, b) => a.message.y - b.message.y);
    for (let i = 0; i < placed.length; i += 1) {
      const earlier = placed[i];
      for (let j = i + 1; j < placed.length && placed[j].message.y - earlier.bottom < 28; j += 1) {
        const later = placed[j];
        if (earlier.left >= later.right || later.left >= earlier.right) continue;
        const { message, index } = later;
        const subject = { diagramType: 'sequence', path: `/messages/${index}/y` };
        if (earlier.message.from === earlier.message.to || message.from === message.to) {
          const requiredY = earlier.bottom + 28;
          report(`Messages "${earlier.message.label}" and "${message.label}" crowd a self-call loop — leave at least 28px after the earlier route ends at y=${earlier.bottom}, including room for the next label.`, {
            code: 'sequence/self-message-overlap',
            subject: { ...subject, from: message.from, to: message.to },
            evidence: { earlierMessage: earlier.message.label, routeBottomY: earlier.bottom, y: message.y, requiredY },
            supportedFixes: discoverFixes && messageFitsAt(index, requiredY) ? [`set ${subject.path} to ${requiredY}`] : [],
          });
        } else {
          report(`Messages "${earlier.message.label}" and "${message.label}" are less than 28px apart and share horizontal space — spread their y values.`, {
            code: 'sequence/message-spacing',
            subject,
            evidence: { otherMessageIndex: earlier.index, minimumClearancePx: 28 },
          });
        }
      }
    }

    // Label masks can extend well past the arrow span, so check the actual
    // label rectangles too — tangent arrows with long labels still collide.
    const labelRects = asArray(sequence.messages)
      .map((m, messageIndex) => messageLabelBox(m, messageIndex))
      .filter(Boolean);
    for (let i = 0; i < labelRects.length; i += 1) {
      for (let j = i + 1; j < labelRects.length; j += 1) {
        if (rectsOverlap(labelRects[i], labelRects[j], -2)) {
          report(`Labels "${labelRects[i].label}" and "${labelRects[j].label}" overlap — spread their message y values or shorten the labels.`, {
            code: 'sequence/message-label-overlap',
            subject: { diagramType: 'sequence', path: `/messages/${labelRects[j].relationIndex}/y` },
            evidence: { otherMessageIndex: labelRects[i].relationIndex },
          });
        }
      }
    }
    problems.push(...cleanLabelRouteClearanceProblems({
      relations: sequence.messages,
      labels: labelRects,
      endpointIds: new Set(participants.keys()),
      pathFor: messagePath,
      diagramType: 'sequence',
      relationCollection: 'messages',
      profile: qualityProfile,
      routeHint: 'spread the message y values, shorten the label, or reorder participants so the adjacent route stays visible'
    }));
    problems.push(...cleanLabelCanvasContainmentProblems({
      labels: labelRects,
      viewBox,
      diagramType: 'sequence',
      relationCollection: 'messages',
      profile: qualityProfile,
      routeHint: 'shorten the label, reorder participants, or enlarge meta.viewBox',
    }));

    // A wrapped note keeps every character (#676), so a note that still reaches a
    // later message or the canvas bottom needs the diagram changed; authored y
    // values and viewBox stay as written. Standard also checks the canvas
    // limit for self-calls since their notes begin below the return leg.
    const bounds = (rect) => ({
      x: Math.round(rect.x * 10) / 10,
      y: Math.round(rect.y * 10) / 10,
      width: Math.round(rect.width * 10) / 10,
      height: Math.round(rect.height * 10) / 10,
    });
    if (readableMessages || hasSelfMessages) {
      const messages = messageList;
      messages.forEach((message, messageIndex) => {
        if (!readableMessages && message.from !== message.to) return;
        const note = noteLayout(message);
        if (!note) return;
        const lines = note.lines.length === 1 ? '1 line' : `${note.lines.length} lines`;
        const bottom = Math.ceil(note.bottom);
        const ownRect = noteRect(message);
        const subject = {
          diagramType: 'sequence',
          message: message.label ?? null,
          path: `/messages/${messageIndex}/note`,
          from: message.from,
          to: message.to,
        };
        if (note.bottom > noteFloor) {
          exceedsTimelineHeight = true;
          // A visible legend needs its own room below the note as well.
          const requiredHeight = Math.max(Math.ceil(viewBox[1] + note.bottom - noteFloor), legendHeight);
          const fix = sequence.meta?.viewBox
            ? `set /meta/viewBox/1 to ${requiredHeight}`
            : `set /meta/viewBox to [${viewBox[0]}, ${requiredHeight}]`;
          report(`Note on message "${message.label}" wraps to ${lines} and ends at y=${bottom}, below the canvas content limit y=${noteFloor} — set meta.viewBox[1] to at least ${requiredHeight}, move the message up, or shorten the note.`, {
            code: 'sequence/note-canvas-limit',
            subject,
            evidence: { lines: note.lines.length, note: bounds(ownRect), canvasLimitY: noteFloor, viewBoxHeight: viewBox[1], requiredViewBoxHeight: requiredHeight },
            supportedFixes: [fix],
          });
        }
        if (!readableMessages) return;
        const blocker = messages
          .map((other, otherIndex) => {
            // Keep a simultaneous pair together and report its overlap once.
            const simultaneous = otherIndex > messageIndex && simultaneousSelfCalls(message, other);
            if (!simultaneous && !(typeof other.y === 'number' && other.y > message.y)) return null;
            const hit = simultaneous
              ? (simultaneousNotesOverlap(note, noteLayout(other)) ? ['note', noteRect(other)] : null)
              : noteObstacles(other).find(([, rect]) => rect && noteHits(message, note, rect));
            return hit ? { message: other, index: otherIndex, kind: hit[0], rect: hit[1] } : null;
          })
          .filter(Boolean)
          .sort((a, b) => a.message.y - b.message.y)[0];
        if (!blocker) return;
        const simultaneous = blocker.message.y === message.y;
        const blockerPath = `/messages/${blocker.index}/${simultaneous ? 'note' : 'y'}`;
        const evidence = {
          lines: note.lines.length,
          note: bounds(ownRect),
          blocker: { message: blocker.message.label ?? null, path: blockerPath, y: blocker.message.y, kind: blocker.kind, bounds: bounds(blocker.rect) },
        };
        if (simultaneous) {
          report(`Note on message "${message.label}" overlaps the note on simultaneous message "${blocker.message.label}" — shorten a note or give both notes more horizontal room.`, {
            code: 'sequence/note-overlap',
            subject,
            evidence,
            supportedFixes: [],
          });
          return;
        }
        const requiredY = Math.ceil(note.bottom + 22);
        report(`Note on message "${message.label}" wraps to ${lines} (down to y=${bottom}) and reaches message "${blocker.message.label}" at y=${blocker.message.y} — move "${blocker.message.label}" and later messages down so it sits at y=${requiredY} or below, or shorten the note.`, {
          code: 'sequence/note-overlap',
          subject,
          evidence: { ...evidence, requiredY },
          supportedFixes: discoverFixes && messageFitsAt(blocker.index, requiredY) ? [`set ${blockerPath} to ${requiredY}`] : [],
        });
      });
    }

    asArray(sequence.segments).forEach((segment, segmentIndex) => {
      if (segment.to <= segment.from) {
        problems.push(`Segment "${segment.label}" has invalid y range (from ${segment.from} to ${segment.to}) — "to" must be greater than "from".`);
      }
      if (segment.from < layout.topY || segment.to > layout.lifelineBottom + 20) {
        const problem = `Segment "${segment.label}" extends outside the canvas — keep its y range between ${layout.topY} and ${layout.lifelineBottom + 20}.`;
        if (segment.to > layout.lifelineBottom + 20) {
          exceedsTimelineHeight = true;
          reportHeight(problem);
        } else problems.push(problem);
      }
      // A frame edge may pass behind a masked message label, but an edge that
      // runs along the arrow itself leaves the reader unable to tell which phase
      // the message belongs to.
      if (readableMessages) {
        for (const edge of ['from', 'to']) {
          const border = segment[edge];
          const path = `/segments/${segmentIndex}/${edge}`;
          for (const [messageIndex, message] of messageList.entries()) {
            if (!Number.isFinite(message.y)) continue;
            const arrowY = messageArrowYs(message).find(y => phaseBorderCrowdsArrow(border, y));
            if (arrowY === undefined) continue;
            const { above, value } = clearMessageEdge(message, edge, border);
            const move = discoverFixes && segmentEdgeFitsAt(segmentIndex, edge, value)
              ? `to ${value} to leave the message ${above ? 'above' : 'below'} it` : null;
            const advice = move ? `move the edge ${move}`
              : 'adjust message spacing and phase boundaries together to preserve phase membership and clear the arrows';
            report(`Segment "${segment.label}" ${edge === 'from' ? 'top' : 'bottom'} edge at y ${border} runs along message "${message.label}" (arrow at y ${arrowY}) — ${advice}.`, {
              code: 'sequence/segment-message-border-run',
              subject: { diagramType: 'sequence', collection: 'segments', index: segmentIndex, path },
              evidence: { segmentLabel: segment.label, edge, borderY: border, messageIndex, messageLabel: message.label, messageY: arrowY, minimumClearancePx: SEGMENT_CLEARANCE },
              supportedFixes: move ? [`set ${path} ${move}`] : [],
            });
          }
        }
      }
      const placement = segmentLabelBox(segment);
      const { label: labelBox, badge } = placement;
      const ownParts = [['label', labelBox], ...(badge ? [['change badge', badge]] : [])];
      for (let index = segmentIndex + 1; index < sequence.segments.length; index += 1) {
        const other = sequence.segments[index];
        const otherPlacement = segmentLabelBox(other);
        const otherParts = [['label', otherPlacement.label], ...(otherPlacement.badge ? [['change badge', otherPlacement.badge]] : [])];
        let collision = null;
        for (const [ownKind, ownRect] of ownParts) {
          const hit = otherParts.find(([, otherRect]) => rectsOverlap(ownRect, otherRect, 0));
          if (hit) {
            collision = { ownKind, ownRect, otherKind: hit[0], otherRect: hit[1] };
            break;
          }
        }
        if (collision) {
          const { ownKind, ownRect, otherKind, otherRect } = collision;
          const ownPath = ownKind === 'change badge' ? `/segments/${segmentIndex}/change` : `/segments/${segmentIndex}/label`;
          const otherPath = otherKind === 'change badge' ? `/segments/${index}/change` : `/segments/${index}/label`;
          const message = ownKind === 'label' && otherKind === 'label'
            ? `Segment labels "${segment.label}" and "${other.label}" overlap — leave more room between the segments' messages near their shared border, or shorten a label.`
            : `Segment "${segment.label}" ${ownKind} and segment "${other.label}" ${otherKind} overlap — leave more room between the segments near their shared border, or shorten a label.`;
          report(message, {
            code: 'sequence/segment-title-overlap',
            subject: {
              diagramType: 'sequence',
              collection: 'segments',
              index: segmentIndex,
              segment: segment.label ?? null,
              path: ownPath,
              otherPath,
            },
            evidence: {
              part: ownKind,
              path: ownPath,
              segmentPath: `/segments/${segmentIndex}`,
              bounds: bounds(ownRect),
              other: {
                segment: other.label ?? null,
                index,
                part: otherKind,
                path: otherPath,
                segmentPath: `/segments/${index}`,
                bounds: bounds(otherRect),
              },
            },
            supportedFixes: [
              'Leave more room between the segments near their shared border.',
              `Shorten /segments/${segmentIndex}/label while preserving its phase meaning.`,
              `Shorten /segments/${index}/label while preserving its phase meaning.`,
            ],
          });
        }
      }
      const availableWidth = Math.max(0, viewBox[0] - 48 - labelBox.x);
      const right = Math.max(...placement.rects.map(rect => rect.x + rect.width));
      if (right > viewBox[0] - 48) {
        const requiredWidth = Math.ceil(right + 48);
        problems.push(`Segment "${segment.label}" label (~${Math.round(right - labelBox.x)}px) exceeds the segment frame's available width (${availableWidth}px) — shorten the label or increase meta.viewBox[0] to at least ${requiredWidth}.`);
      }
      // Segment labels are drawn above messages and notes and step up to stay
      // clear of them. Showcase checks all titles; change pills also need clearance.
      const covered = segmentLabelBlocker(placement);
      if (covered) {
        // Offer candidate starts whose label and badge land clear inside the segment.
        const clearCandidates = [];
        for (let distance = 1; discoverFixes && distance <= 300 && clearCandidates.length < 4; distance += 1) {
          for (const candidate of [segment.from + distance, segment.from - distance]) {
            if (candidate < layout.topY || candidate >= segment.to) continue;
            if (!messageList.every(m => typeof m.y !== 'number' || m.y === segment.from || (m.y < segment.from) === (m.y < candidate))) continue;
            if (hasSelfMessages && messageList.some(m => splitsLoop(m, 'from', candidate) && !splitsLoop(m, 'from', segment.from))) continue;
            if (readableMessages && messageList.some(m => typeof m.y === 'number'
              && messageArrowYs(m).some(y => phaseBorderCrowdsArrow(candidate, y)))) continue;
            const moved = { ...segment, from: candidate };
            const movedPlacement = placeSegmentLabel(moved, segment);
            if (segmentLabelBlocker(movedPlacement)) continue;
            if (Math.max(...movedPlacement.rects.map(rect => rect.x + rect.width)) > viewBox[0] - 48) continue;
            if (sequence.segments.some((other, index) => index !== segmentIndex
              && segmentLabelBox(other).rects.some(rect => segmentLabelOverlaps(movedPlacement, rect, 0)))) continue;
            clearCandidates.push(candidate);
            if (clearCandidates.length >= 4) break;
          }
        }
        const fromPath = `/segments/${segmentIndex}/from`;
        const blocker = covered.message ? `the ${covered.kind} of message "${covered.message.label}"` : `participant header "${covered.participant}"`;
        const fix = covered.message ? ` or that message so they are further apart${covered.kind === 'note' ? ', or shorten the note' : ''}` : ' or shorten its label';
        segmentClearCandidates.set(fromPath, clearCandidates);
        report(`Segment "${segment.label}" ${badge ? 'label or change badge' : 'label'} would cover ${blocker} — move the segment start (from: ${segment.from})${fix}.`, {
          code: 'sequence/segment-label-overlap',
          subject: { diagramType: 'sequence', segment: segment.label ?? null, path: fromPath },
          evidence: {
            label: bounds(labelBox),
            ...(badge ? { badge: bounds(badge) } : {}),
            attempts: 4,
            covered: { kind: covered.kind, ...(covered.message ? { message: covered.message.label ?? null } : { participant: covered.participant }),
              path: covered.path, bounds: bounds(covered.rect) },
          },
          supportedFixes: clearCandidates.length ? [`set ${fromPath} to ${clearCandidates[0]}`] : [],
        });
      }
    });

    for (const [index, activation] of asArray(sequence.activations).entries()) {
      const knownParticipant = participants.has(activation.participant);
      if (!knownParticipant) {
        const message = `Activation references unknown participant "${activation.participant}".`;
        problems.push(message);
        diagnostics.push({
          code: 'sequence/unknown-activation-participant', severity: 'error', message,
          subject: { diagramType: 'sequence', path: `/activations/${index}/participant` },
          evidence: { unknownParticipantId: activation.participant, candidates: [] },
          supportedFixes: ['Check the source for the intended participant for this activation.'],
        });
      }
      if (activation.to <= activation.from) problems.push(`Activation for "${activation.participant}" has invalid time range — "to" must be greater than "from".`);
      if (knownParticipant && activation.to > activation.from && activation.from < layout.lifelineTop) {
        report(`Activation for "${activation.participant}" starts at y=${activation.from}, above the lifeline top y=${layout.lifelineTop}.`, {
          code: 'sequence/activation-start',
          subject: { diagramType: 'sequence', path: `/activations/${index}/from` },
          evidence: {
            participant: activation.participant, from: activation.from, to: activation.to,
            lifelineTop: layout.lifelineTop,
          },
          supportedFixes: [`Keep the activation start at or below y=${layout.lifelineTop} on the lifeline.`],
        });
      }
      if (Array.isArray(sequence.meta?.viewBox) && knownParticipant
        && activation.to > activation.from && activation.to > layout.lifelineBottom) {
        exceedsTimelineHeight = true;
        report(`Activation for "${activation.participant}" ends at y=${activation.to}, beyond the lifeline bottom y=${layout.lifelineBottom}.`, {
          code: 'sequence/timeline-height',
          subject: { diagramType: 'sequence', path: `/activations/${index}/to` },
          evidence: {
            participant: activation.participant, from: activation.from, to: activation.to,
            lifelineBottom: layout.lifelineBottom, viewBoxHeight: viewBox[1],
            requiredViewBoxHeight: timelineRequiredHeight,
          },
          supportedFixes: ['Keep the activation within the timeline or grow the canvas to preserve its timing.'],
        });
      }
    }

    const lastParticipant = asArray(sequence.participants)[asArray(sequence.participants).length - 1];
    if (lastParticipant && participants.get(lastParticipant.id).cx + layout.participantW / 2 > viewBox[0] - 40) {
      const requiredWidth = Math.ceil(participants.get(lastParticipant.id).cx + layout.participantW / 2 + 40);
      report(`Participants exceed viewBox width (${viewBox[0]}px) — set meta.viewBox[0] to at least ${requiredWidth}.`, {
        code: 'sequence/participant-canvas-width',
        subject: { diagramType: 'sequence', path: '/meta/viewBox' },
        evidence: { viewBoxWidth: viewBox[0], requiredViewBoxWidthPx: requiredWidth, columnFit },
        supportedFixes: ['Grow /meta/viewBox width to fit every participant without dropping lifelines.'],
      });
    }

    // Showcase must not silently drop the implicit legend because late content
    // leaves no room for it; give the exact canvas height instead.
    if (readableMessages && !explicitLegend && legendHeight > viewBox[1] && legendOverflowsVertically(contentBottom)) {
      exceedsTimelineHeight = true;
      reportHeight(`Sequence content ends at y=${contentBottom}, leaving no room for the legend below it — set meta.viewBox[1] to at least ${legendHeight} or omit meta.viewBox so the canvas grows.`);
    }

    if (problems.length) {
      throwDiagnosticProblems('Sequence layout validation failed', problems, {
        subject: { diagramType: 'sequence' },
        diagnostics,
      });
    }
  }

  function canShareScheduleRow(a, b) {
    return !rectsOverlap(messageRouteBox(a), messageRouteBox(b))
      && !rectsOverlap(messageLabelBox(a), messageLabelBox(b));
  }

  function proposeSchedule(rows, rowGap, originalNotes) {
    const messages = asArray(sequence.messages);
    const ys = messages.map(message => message.y);
    const newY = [...ys];
    const obstacles = messages.map(message => noteObstacles(message)
      .map(([, rect]) => rect && { ...rect, y: rect.y - message.y }));
    const spans = messages.map(message => messagePath(message).points.map(([x]) => x).sort((a, b) => a - b));
    const routeClearance = readableMessages ? 4 : 2;

    function spacing(i, j) {
      const [left, right] = spans[i];
      const [otherLeft, otherRight] = spans[j];
      if (left < otherRight && otherLeft < right) return 28;
      const [label] = obstacles[i];
      const [otherLabel] = obstacles[j];
      return rectsOverlap(label, otherLabel, -2) ? label.height - 2 : 0;
    }

    function verticalRouteClearance(label, [left, right]) {
      const gap = Math.max(0, label.x - right, left - label.x - label.width);
      return gap < routeClearance ? Math.sqrt(routeClearance ** 2 - gap ** 2) : 0;
    }

    function clearsEarlierMessage(i, j, y) {
      const [label, , note] = obstacles[i];
      const [otherLabel] = obstacles[j];
      const routeGap = verticalRouteClearance(label, spans[j]);
      const labelGap = verticalRouteClearance(otherLabel, spans[i]);
      const earlier = newY[i];
      y = Math.max(y, earlier + label.y + label.height + routeGap);
      if (labelGap && y + otherLabel.y + otherLabel.height > earlier - labelGap + 0.0001) {
        y = Math.max(y, earlier - otherLabel.y + labelGap);
      }
      if (!note) return y;
      const top = note.y + earlier;
      const movedNote = { ...note, y: top };
      if (!obstacles[j].some(rect => rect && rectsOverlap(movedNote, { ...rect, y: rect.y + y }, 2))) return y;
      return Math.ceil(top + note.height + 22);
    }

    const scheduled = [];
    for (const row of rows) {
      const previous = scheduled.at(-1);
      const originalY = ys[row[0]];
      let y = originalY;
      if (previous !== undefined) {
        const gap = minimumRowGap(originalY - ys[previous], rowGap);
        y = Math.max(y, newY[previous] + gap);
        // Disjoint arrows can sit closer than a frame separating their phases.
        if (readableMessages && segments.some(segment => regionOrder(segment, ys[previous]) !== regionOrder(segment, originalY))) {
          y = Math.max(y, newY[previous] + 2 * SEGMENT_CLEARANCE);
        }
        // A subpixel gap can round to zero at the new, larger coordinate.
        if (gap > 0 && y === newY[previous]) y += rowGap;
      }
      for (const j of row) {
        for (const i of scheduled) y = Math.max(y, newY[i] + spacing(i, j));
      }
      // A shift can enter another label or note's range. Once past an
      // obstacle, a group can only move farther away from it.
      let previousY;
      do {
        previousY = y;
        for (const i of scheduled) {
          for (const j of row) y = Math.max(y, clearsEarlierMessage(i, j, y));
        }
      } while (y > previousY);
      for (const i of row) newY[i] = y;
      scheduled.push(...row);
    }

    const boundaries = mapScheduleBoundaries(sequence, scheduled.map(i => ys[i]), scheduled.map(i => newY[i]),
      scheduled.map(i => obstacles[i][2]), readableMessages, originalNotes);
    if (!boundaries) return null;
    const changes = [];
    const replace = (path, oldValue, value) => {
      if (value !== oldValue) changes.push({ op: 'replace', path, value });
      return value;
    };
    const candidate = {
      ...sequence,
      messages: messages.map((message, i) => ({ ...message, y: replace(`/messages/${i}/y`, message.y, newY[i]) })),
    };
    for (const collection of ['segments', 'activations']) {
      if (!sequence[collection]) continue;
      candidate[collection] = sequence[collection].map((region, i) => ({
        ...region,
        from: replace(`/${collection}/${i}/from`, region.from, boundaries.get(region.from).y),
        to: replace(`/${collection}/${i}/to`, region.to, boundaries.get(region.to).y),
      }));
    }
    return changes.length ? { candidate, changes } : null;
  }

  function renderParticipant(participant) {
    const fill = componentFill[participant.type] || 'c-external';
    const hasSub = participant.sublabel != null && participant.sublabel !== '';
    const { title, detail } = participantLines.get(participant.id);
    const labelFontSize = wrap ? 12 : fittedNodeFontSize(participant.label, brandLabelFitWidth(participant, layout.participantW), 11, 8);
    // Fitting a smaller title moves its top down; lift the whole text block equally.
    const fittedTextOffset = (11 - labelFontSize) / 2;
    const sublabelFontSize = wrap ? detailSize : hasSub ? fittedNodeFontSize(participant.sublabel, layout.participantW, readableSublabelPreferred, readableSublabelMinimum) : 0;
    const labelY = wrap ? layout.topY + 39 : layout.topY + (hasSub ? layout.participantLabelY : layout.participantSingleLabelY) - fittedTextOffset;
    const sublabelY = wrap ? labelY + title.length * 18 : layout.topY + layout.participantSublabelY - fittedTextOffset;
    const sub = hasSub
      ? `\n          <text data-detail="context" x="${participant.cx}" y="${sublabelY}" class="t-muted" font-size="${sublabelFontSize}" text-anchor="middle">${lineSpans(detail, participant.cx, 16)}</text>`
      : '';
    const brand = renderBrandMark(participant, { x: participant.x + layout.participantW - 22, y: layout.topY + 6 });
    // drilldowns / href 简写一并解析：单目标会包 <a> + 角标，多目标只写 Passport 属性
    const drilldowns = resolveNodeDrilldowns(participant);
    const passport = {
      kind: participant.type,
      sublabel: participant.sublabel,
      context: i18nText(sequence.meta.locale, 'node.context.sequence'),
      drilldowns,
      href: participant.href,
      ...brandMetadataFor(participant),
    };
    const mark = drilldowns.length
      ? `\n          ${renderDrilldownMark({ x: participant.x, y: layout.topY, width: layout.participantW, height: layout.participantH })}`
      : '';
    const tileInset = 5;
    const tileSize = 12;
    const tileOrigin = Math.round((tileInset + tileSize / 6) * 100) / 100;
    const sigil = renderSemanticSigil(participant.type, {
      icon: participant.icon,
      x: Math.round((participant.x + tileOrigin) * 100) / 100,
      y: Math.round((layout.topY + tileOrigin) * 100) / 100,
      badgeSize: tileSize,
    });
    const changeBadge = renderChangeBadge(participant, nodeChangeBadgePos({
      x: participant.x,
      y: layout.topY,
      width: layout.participantW,
      height: layout.participantH,
    }, { rx: 8, rightInset: brand ? 26 : 0, avoid: [
      sigil && { x: participant.x + tileInset, y: layout.topY + tileInset, width: tileSize, height: tileSize },
      centredTextBox(participant.cx, labelY, labelFontSize, participant.label),
      hasSub && centredTextBox(participant.cx, sublabelY, sublabelFontSize, participant.sublabel),
    ] }));
    const badge = changeBadge ? `\n          ${changeBadge}` : '';
    return wrapSingleChildAnchor(`        <g ${focusNodeAttrs(participant.id, participant.label, passport, sequence.meta.locale)}${changeNodeAttrs(changeReview, participant)} data-node-card="">
          ${focusNodeTitle(participant.label, passport)}
          <rect x="${participant.x}" y="${layout.topY}" width="${layout.participantW}" height="${layout.participantH}" rx="8" class="c-mask"/>
          <rect x="${participant.x}" y="${layout.topY}" width="${layout.participantW}" height="${layout.participantH}" rx="8" class="${fill}"${animateAttr(sequence.meta, 'node', participant.index)} stroke-width="1.5"/>
          ${sigil}${brand ? `\n          ${brand}` : ''}
          <text data-node-label=""${hasSub ? ' data-detail-anchor=""' : ''} x="${participant.cx}" y="${labelY}" class="t-primary" font-size="${labelFontSize}" font-weight="600" text-anchor="middle">${lineSpans(title, participant.cx, 18)}</text>${sub}${mark}${badge}
        </g>`, drilldowns);
  }

  // Lifelines never enter the legend band. The legend is placed below all
  // timeline content, so stopping above its title still reaches every message.
  function lifelineEnd() {
    const legend = measureLegend(legendEntries, legendLayout());
    return legend?.titleY == null ? layout.lifelineBottom : Math.min(layout.lifelineBottom, legend.titleY - 22);
  }

  function renderLifeline(participant, end) {
    return `        <path d="M ${participant.cx} ${layout.lifelineTop} L ${participant.cx} ${end}" class="a-default" stroke-width="0.8" stroke-dasharray="3,7"/>`;
  }

  function renderSegment(segment, index) {
    return `        <rect data-graph-role="structural-frame" data-composition-frame-kind="segment" data-composition-frame-id="${index}"${changeFrameAttrs(changeReview, segmentFrame(segment))} x="48" y="${segment.from}" width="${viewBox[0] - 96}" height="${segment.to - segment.from}" rx="10" class="c-lane" stroke-width="1"/>`;
  }

  function renderSegmentLabel(segment, index) {
    const { label, badgePos } = segmentLabelBox(segment);
    const badge = renderChangeBadge(segment, badgePos);
    return `        <g data-graph-role="segment-label" data-segment-id="${index}"${changeFrameAttrs(changeReview, segmentFrame(segment))}>
          <rect x="${label.x}" y="${label.y}" width="${label.width}" height="${label.height}" rx="3" class="c-mask"/>
          <text x="${label.x + 6}" y="${label.y + 13}" class="t-muted" font-size="9" font-weight="600">${esc(segment.label)}</text>${badge ? `\n          ${badge}` : ''}
        </g>`;
  }

  function renderActivation(activation) {
    const participant = participants.get(activation.participant);
    // In a change review colour means change, so activation bars stay neutral.
    const fill = changeReview.active
      ? 'c-activation-review'
      : componentFill[activation.type] || componentFill[participant.type] || 'c-external';
    const { x, y, width, height } = activationRect(activation);
    return `        <rect x="${x}" y="${y}" width="${width}" height="${height}" rx="3" class="c-mask"/>
        <rect x="${x}" y="${y}" width="${width}" height="${height}" rx="3" class="${fill}" stroke-width="1"/>`;
  }

  function messageLabel(message) {
    const box = messageLabelBox(message);
    const center = box.x + box.width / 2;
    const y = box.y + 10;
    // A colored line gets a label in the same color, as in the legend swatches.
    // Gray lines (default and return) keep the readable muted text color.
    const accent = ['emphasis', 'security', 'dashed'].includes(message.variant) ? edgeLabelAccent(message.variant) : 't-muted';
    return `        <g data-detail="context">
          <rect x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height - 4}" rx="3" class="c-mask"/>
          <text x="${center}" y="${y}" class="${accent}" font-size="${messageFontSize}" text-anchor="middle">${lineSpans(messageLines(message), center, 16, renderChangeEdgePrefix(message))}</text>
        </g>`;
  }

  function noteBackdrop(message) {
    const note = noteRect(message);
    if (!note) return '';
    const box = { x: note.x - 2, y: note.y - 2, width: note.width + 4, height: note.height + 4 };
    const crossed = asArray(sequence.segments).some((segment) => [segment.from, segment.to]
      .some((border) => border >= box.y && border <= box.y + box.height));
    if (!crossed) return '';
    // The backdrop clears decorative frames, never another message. Standard
    // quality can retain overlapping annotations that showcase rejects.
    const coversMessage = asArray(sequence.messages).some((other) => other !== message
      && [messageLabelBox(other), messageRouteBox(other), noteRect(other)]
        .some((rect) => rect && rectsOverlap(box, rect, 0)));
    if (coversMessage) return '';
    return `\n        <rect data-detail="context" data-graph-role="message-note-background" x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}" rx="2" class="c-mask" pointer-events="none"/>`;
  }

  function renderMessage(message, index) {
    const { points } = messageGeometry(message);
    const [cls, marker] = arrowClass[message.variant || 'default'] || arrowClass.default;
    const strokeWidth = message.variant === 'emphasis' ? 1.8 : 1.4;
    const isReturn = message.variant === 'return';
    const dash = isReturn ? ' stroke-dasharray="4,4"' : '';
    const effectiveMarker = changeMarkerFor(message, marker, changeReview);
    const startPort = isReturn ? '' : ` marker-start="url(#${portMarkerId(markerTone(effectiveMarker))})"`;
    const noteBox = noteLayout(message);
    const noteContent = noteBox?.lines.length > 1
      ? noteBox.lines.map((line, lineIndex) => `<tspan x="${noteBox.textX}" dy="${lineIndex ? noteBox.lineHeight : 0}">${esc(line)}</tspan>`).join('')
      : esc(message.note);
    // Notes carry message conditions and already reserve timeline space. Keep
    // them readable at the default depth; Map still hides context without reflow.
    const note = noteBox
      ? `\n        <text data-detail="context" x="${noteBox.textX}" y="${noteBox.baseline}" class="t-muted" font-size="${noteBox.fontSize}"${noteBox.anchor ? ` text-anchor="${noteBox.anchor}"` : ''}>${noteContent}</text>`
      : '';
    return `        <g ${focusEdgeAttrs(message.from, message.to, message.label, index, message.id)}${changeEdgeAttrs(changeReview, message)}>
${messageLabel(message)}
          <path data-composition-edge-from="${esc(message.from)}" data-composition-edge-to="${esc(message.to)}"${message.id ? ` data-composition-edge-id="${esc(message.id)}"` : ''} data-composition-points="${routePointsValue(points)}" d="${polylinePath(points)}" class="${cls}"${animateAttr(sequence.meta, 'edge', index)} stroke-width="${strokeWidth}" stroke-linecap="round"${dash}${startPort} marker-end="url(#${effectiveMarker})"/>${noteBackdrop(message)}${note}
        </g>`;
  }


  function legendLayout(unfit = explicitLegend ? 'error' : 'hide', bottom = contentBottom) {
    return {
      x: 40,
      baselineY: layout.legendY,
      width: legendWidth,
      // The same content-based budget as legendRequiredHeight(): a wrapped
      // legend may use any rows it needs as long as it stays below the content.
      minTitleY: Math.max(layout.lifelineTop, bottom + LEGEND_CONTENT_GAP),
      unfit,
      diagramType: 'sequence',
    };
  }

  function renderLegend(unfit) {
    return renderResolvedLegend({
      entries: legendEntries,
      locale: sequence.meta.locale,
      layout: legendLayout(unfit),
      renderSwatch: (entry) => renderChangeLegendSwatch(entry)
        || `<path d="M ${entry.x} ${entry.baseline - 3} L ${entry.x + 34} ${entry.baseline - 3}" class="${entry.className}" stroke-width="${entry.strokeWidth || 1.4}" stroke-linecap="round"${entry.dash ? ` stroke-dasharray="${entry.dash}"` : ''} marker-end="url(#${entry.marker})"/>`,
    });
  }

  function renderSvg(legend) {
    const participantList = [...participants.values()];
    // Same default-canvas contract as lifecycle: 920x760 is below the 1.55 wide
    // ratio, so without intrinsic-height the desktop Reader can neither narrow
    // nor scroll it and every default sequence fails the browser gate.
    const readerFit = sequence.meta?.viewBox ? '' : ` data-reader-fit="width-first" data-reader-min-text="${detailSize}"`;
    return `      <svg viewBox="0 0 ${viewBox[0]} ${viewBox[1]}" data-sequence-column-fit="${columnFit}"${reflow ? ' data-degradation-rung="3"' : wrap ? ' data-degradation-rung="1"' : ''}${readerFit} ${svgRootAttrs(sequence.meta, qualityProfile, rendererEnv().ARCHIFY_QUALITY_PROFILE)} data-motion-choreography="sequence">
${svgAccessibleText(sequence.meta, 'sequence')}
${renderDefinitions(changeMarkerDefinitions(changeReview, { connector: true }), { connector: true, fixedMarkerSize: [13, 9.1] })}

        <!-- Background Grid -->
        <rect width="100%" height="100%" fill="url(#grid)" />

        <!-- Time Segments -->
${asArray(sequence.segments).map(renderSegment).join('\n\n')}

        <!-- Lifelines -->
${participantList.map((participant) => renderLifeline(participant, lifelineEnd())).join('\n')}

        <!-- Activations -->
${asArray(sequence.activations).map(renderActivation).join('\n')}

        <!-- Messages -->
${asArray(sequence.messages).map(renderMessage).join('\n\n')}

        <!-- Segment Labels -->
${asArray(sequence.segments).map(renderSegmentLabel).join('\n')}

        <!-- Participants -->
${participantList.map(renderParticipant).join('\n\n')}

        <!-- Legend -->
${legend}
      </svg>`;
  }

  const getNoteRects = () => asArray(sequence.messages).map(message => noteRect(message));
  try {
    return withIsolatedDiagnosticRecording(() => {
      validateSequence();
      const legend = renderLegend();
      return { svg: renderSvg(legend), hasVisibleLegend: Boolean(legend.trim()), getNoteRects, segmentLabelBox, layout, viewBox };
    }, { capture: discoverFixes });
  } catch (error) {
    if (!error.archifyDiagnostics?.length) throw error;
    // Keep the original schedule and diagnostics if an offset loses
    // clearance from another label, note or phase title.
    if (adjustedForBars) return evaluateSequence(originalSequence, { reflow, wrap, discoverFixes, qualityProfile, clearBars: false });
    // Measure visibility on the rejected layout without replacing its original diagnostics.
    const legend = renderLegend('hide');
    const hasVisibleLegend = Boolean(legend.trim());
    const renderUncheckedSvg = () => renderSvg(legend);
    const expectsVisibleLegend = legendEntries.length > 0;
    const requiredHeight = Math.ceil(automaticHeight);
    return { error, hasVisibleLegend, expectsVisibleLegend, proposeSchedule, canShareScheduleRow, getNoteRects,
      segmentClearCandidates, hitsNewHeader, layout, exceedsTimelineHeight, requiredHeight, renderUncheckedSvg };
  }
}

function sameScheduleTime(message, other) {
  return message.y === other?.y;
}

function groupScheduleRows(messages, canShareRow) {
  const rows = [];
  let sameTime = [];
  for (const [index, message] of messages.entries()) {
    if (!sameScheduleTime(message, messages[index - 1])) sameTime = [];
    const matches = sameTime.filter(row => row.some(i => canShareRow(messages[i], message)));
    const [row] = matches;
    if (!row) {
      const newRow = [index];
      sameTime.push(newRow);
      rows.push(newRow);
    } else {
      // Sharing a row is transitive. If one pair must share a row while
      // another pair on that row collides, no edit can preserve both.
      // Rejoining an earlier row would reverse the order of intervening messages.
      if (matches.length > 1 || row !== sameTime.at(-1) || row.some(i => !canShareRow(messages[i], message))) return null;
      row.push(index);
    }
  }
  return rows;
}

function minimumRowGap(originalGap, rowGap) {
  return originalGap <= 0 ? 0 : Math.min(originalGap, rowGap);
}

function noteSideOfBoundary(note, boundary) {
  if (note.y + note.height <= boundary) return -1;
  if (note.y >= boundary) return 1;
  return 0;
}

const SEGMENT_CLEARANCE = 4;

function messageBeforeEdge(y, edge, border) {
  // Both endpoints belong to the phase.
  return edge === 'to' ? y <= border : y < border;
}

function clearSegmentEdge(y, edge, border, endY = y) {
  const above = messageBeforeEdge(y, edge, border);
  return { above, value: above ? endY + SEGMENT_CLEARANCE : y - SEGMENT_CLEARANCE };
}

function preservesNoteSide(note, border, movedNote, movedBorder) {
  const side = noteSideOfBoundary(note, border);
  return !side || side === noteSideOfBoundary(movedNote, movedBorder);
}

function regionOrder(region, y) {
  return y < region.from ? -1 : y > region.to ? 1 : 0;
}

function preservesMessageRegions(sequence, message, moved, note, movedNote, candidate = sequence) {
  for (const collection of ['segments', 'activations']) {
    for (const [index, original] of asArray(sequence[collection]).entries()) {
      const region = candidate[collection][index];
      if (regionOrder(original, message.y) !== regionOrder(region, moved.y)) return false;
      if (collection !== 'segments' || !note) continue;
      for (const edge of ['from', 'to']) {
        if (!preservesNoteSide(note, original[edge], movedNote, region[edge])) return false;
      }
    }
  }
  return true;
}

function mapScheduleBoundaries(sequence, ys, newY, notes, showcase, originalNotes) {
  const boundaries = new Map();
  for (const collection of ['segments', 'activations']) {
    const clearance = showcase && collection === 'segments' ? SEGMENT_CLEARANCE : 0;
    for (const region of asArray(sequence[collection])) {
      for (const side of ['from', 'to']) {
        const original = region[side];
        if (!boundaries.has(original)) boundaries.set(original, { min: -Infinity, max: Infinity });
        const range = boundaries.get(original);
        for (const [i, y] of ys.entries()) {
          // Keep excluded messages strictly outside, allowing for authored subpixel gaps.
          const beforeBoundary = messageBeforeEdge(y, side, original);
          const included = side === 'to' ? beforeBoundary : !beforeBoundary;
          const gap = clearance || (included ? 0 : Math.min(1, Math.abs(original - y)));
          if (beforeBoundary) {
            range.min = Math.max(range.min, newY[i] + gap);
          } else {
            range.max = Math.min(range.max, newY[i] - gap);
          }
          if (collection !== 'segments' || !notes[i]) continue;
          const note = notes[i];
          // A different canvas can change the line count. Determine membership
          // on the authored canvas and reserve space for the new line breaks.
          const noteSide = originalNotes
            ? noteSideOfBoundary(originalNotes[i], original)
            : noteSideOfBoundary(note, original - y);
          if (noteSide < 0) range.min = Math.max(range.min, newY[i] + note.y + note.height);
          if (noteSide > 0) range.max = Math.min(range.max, newY[i] + note.y);
        }
      }
    }
  }
  const ordered = [...boundaries].sort(([a], [b]) => a - b);
  // When reflowing onto a flexible canvas, keep a visible gap between
  // phases instead of squeezing the two borders onto adjacent pixels.
  const separation = originalNotes ? 2 * SEGMENT_CLEARANCE : 1;
  const steps = ordered.map(([original], i) => i === 0 ? 1 : Math.min(separation, original - ordered[i - 1][0]));
  for (let i = ordered.length - 1; i >= 0; i--) {
    const [, range] = ordered[i];
    if (i + 1 < ordered.length) range.max = Math.min(range.max, ordered[i + 1][1].max - steps[i + 1]);
    if (range.min > range.max) return null;
  }
  const lastY = ys.at(-1);
  const firstTailIndex = ordered.findIndex(([original]) => original > lastY);
  let lower = -Infinity;
  const headLength = firstTailIndex < 0 ? ordered.length : firstTailIndex;
  for (let i = 0; i < headLength; i++) {
    const [original, range] = ordered[i];
    const right = ys.findIndex(y => y > original);
    let shift = right === 0 ? newY[0] - ys[0] : newY.at(-1) - lastY;
    if (right > 0) {
      const left = right - 1;
      const leftShift = newY[left] - ys[left];
      const rightShift = newY[right] - ys[right];
      shift = leftShift + (rightShift - leftShift) * (original - ys[left]) / (ys[right] - ys[left]);
    }
    const y = shift === 0 && original >= lower + steps[i] && original >= range.min && original <= range.max
      ? original : Math.max(lower + steps[i], range.min, Math.min(range.max, Math.round(original + shift)));
    if (y <= lower || y > range.max) return null;
    range.y = lower = y;
  }
  if (firstTailIndex >= 0) {
    // Use existing slack first, then shift the entire tail to preserve its intervals.
    const tail = ordered.slice(firstTailIndex);
    const first = tail[0][0];
    const tailShift = tail.reduce((shift, [original, range]) => Math.max(shift, range.min - original),
      first > lower ? 0 : lower + steps[firstTailIndex] - first);
    for (const [original, range] of tail) {
      const y = original + tailShift;
      if (y <= lower || y > range.max) return null;
      range.y = lower = y;
    }
  }
  return boundaries;
}

const VERTICAL_PROBLEMS = new Set([
  'sequence/message-spacing', 'sequence/message-label-overlap', 'sequence/note-overlap',
  'sequence/segment-message-border-run', 'sequence/segment-label-overlap', 'sequence/segment-title-overlap',
  'composition/label-route-clearance', 'composition/container-border-run', 'composition/ambiguous-corridor',
]);

export function renderSequence(sequence, {
  discoverFixes = true, template: customTemplate, sourceEvidence, qualityProfile = sequence.meta?.quality_profile,
} = {}) {
  const result = evaluateSequence(sequence, { discoverFixes, qualityProfile });
  const { svg, error } = result;
  // The strip above a segment must clear the participant headers too.
  const headerConflict = sequence.segments?.some(s => s.from < 82 + 60 + 22);
  if (!error && !headerConflict) return svg;
  if (rendererEnv().ARCHIFY_AUTOMATIC_REFLOW === '1' && !sequence.meta?.viewBox && !sequence.meta?.column_fit
      && qualityProfile === 'showcase' && !sequence.activations?.some(a => a.to <= a.from)
      && !sequence.segments?.some(s => s.to <= s.from)) {
    for (const reflow of headerConflict ? [true] : [false, true]) {
      const next = evaluateSequence(sequence, { qualityProfile, wrap: true, reflow });
      if (!next.error && (!result.hasVisibleLegend || next.hasVisibleLegend)) return next.svg;
    }
  }
  if (!error) return svg;
  const diagnostics = error.archifyDiagnostics;
  if (!discoverFixes) throw error;
  const template = customTemplate === undefined
    ? (defaultTemplate ??= fs.readFileSync(new URL('../../assets/template.html', import.meta.url), 'utf8'))
    : customTemplate;
  const compileProbe = (candidate, options) => {
    const { svg, error, hasVisibleLegend } = evaluateSequence(candidate, options);
    if (error) throw error;
    return { renderSvg: () => svg, hasVisibleLegend };
  };
  const verifyReference = referenceProbe(sequence, 'messages', compileProbe, {
    template, sourceEvidence, qualityProfile, hasVisibleLegend: result.hasVisibleLegend,
  });
  const verifyHeightRepair = referenceProbe(sequence, 'messages', compileProbe, {
    template, sourceEvidence, qualityProfile,
    hasVisibleLegend: result.hasVisibleLegend || result.expectsVisibleLegend,
  });
  const canProbe = canProbeSceneRepairs(sequence, { template, discoverFixes });
  addReferenceRepairs(sequence, diagnostics, verifyReference);
  for (const diagnostic of diagnostics) {
    if (diagnostic.code !== 'sequence/segment-label-overlap' || !diagnostic.supportedFixes?.length) continue;
    const segmentIndex = Number(diagnostic.subject.path.split('/')[2]);
    const candidates = result.segmentClearCandidates?.get(diagnostic.subject.path) ?? [];
    const verified = canProbe ? candidates.find(value => {
      const candidate = {
        ...sequence,
        segments: asArray(sequence.segments).map((segment, index) => index === segmentIndex ? { ...segment, from: value } : segment),
      };
      const candidateResult = evaluateSequence(candidate, { discoverFixes: false, qualityProfile });
      if (candidateResult.error) return false;
      if ((result.hasVisibleLegend || candidateResult.hasVisibleLegend) && !candidateResult.svg.includes(' data-legend=""')) return false;
      return repairOutputIsClean(renderDiagramHtml({
        template, diagramType: 'sequence',
        meta: qualityProfile ? { ...candidate.meta, quality_profile: qualityProfile } : candidate.meta,
        cards: candidate.cards, sourceEvidence, diagram: candidate, svg: candidateResult.svg,
      }), qualityProfile);
    }) : undefined;
    diagnostic.supportedFixes = verified === undefined ? [] : [`set ${diagnostic.subject.path} to ${verified}`];
  }
  let presentationRepaired = canProbe && addPresentationRepair(sequence, diagnostics, result, verifyReference, verifyHeightRepair);
  if (!presentationRepaired) {
    addCardBackedLabelRepair(sequence, 'participants',
      diagnostics.filter(({ code }) => code === 'sequence/participant-label-overflow'), {
        role: 'participant', verifyReference,
        fits: (participant, { evidence }) => textUnits(participant.id) * 6.8 <= evidence.availableWidth
          && minimumNodeTextWidth(participant.id, 8) <= availableNodeTextWidth(brandLabelFitWidth(participant, evidence.participantWidth)),
      });
    presentationRepaired = canProbe && addCardBackedSublabelRepair(sequence, 'participants', diagnostics, {
      role: 'participant', verifyReference,
      affected: diagnostics.filter(({ code }) => code === 'sequence/participant-sublabel-overflow'),
    });
  }
  const messages = asArray(sequence.messages);
  const ids = new Set(asArray(sequence.participants).map(participant => participant.id));
  if (template && !presentationRepaired && messages.length > 0 && messages.length <= 64
      && messages.every(({ from, to, y }, i) => ids.has(from) && ids.has(to) && from !== to
        && Number.isFinite(y) && (i === 0 || messages[i - 1].y <= y))
      && diagnostics.every(({ code }) => VERTICAL_PROBLEMS.has(code))) {
    addVerifiedSchedule(sequence, diagnostics, result, { template, sourceEvidence, qualityProfile });
  }
  throwDiagnosticError(error.message, diagnostics);
}

function addPresentationRepair(sequence, diagnostics, result, verifyReference, verifyHeightRepair = verifyReference) {
  function tryRepair(affected, kind, changes, condition, probe = verifyReference) {
    if (!probe(changes, applyRepairChanges)) return false;
    addVerifiedSceneRepair(sequence, diagnostics, { affected, kind, changes, condition });
    return true;
  }

  const errors = diagnostics.filter(({ severity }) => severity === 'error');
  const heightProblems = errors.filter(({ code, evidence }) =>
    (code === 'sequence/self-message-timeline' && evidence.requiredViewBoxHeight !== undefined)
    || code === 'sequence/timeline-height' || code === 'sequence/note-canvas-limit' || code === 'legend/vertical-overflow');
  const viewBox = sequence.meta?.viewBox;
  if (Array.isArray(viewBox)) {
    const widthProblems = errors.filter(({ code }) => code === 'sequence/participant-canvas-width');
    const rightLabelProblems = errors.filter(({ code, evidence }) =>
      code === 'composition/label-canvas-containment' && evidence.overflowPx?.right > 0
      && Object.keys(evidence.overflowPx).length === 1);
    if (widthProblems.length > 0 && (widthProblems.length === errors.length
      || (sequence.meta?.column_fit === 'fixed' && widthProblems.length + rightLabelProblems.length === errors.length))) {
      const [width, height] = viewBox;
      const requiredWidth = Math.ceil(Math.max(
        ...widthProblems.map(({ evidence }) => evidence.requiredViewBoxWidthPx),
        ...rightLabelProblems.map(({ evidence }) => width + evidence.overflowPx.right),
      ));
      const widths = new Set([requiredWidth]);
      if (predictedFixedWidthOverflow({ viewBoxWidth: requiredWidth, viewBoxHeight: height })) {
        widths.add(Math.ceil(height * DECLARED_WIDE_READER_RATIO));
      }
      for (const nextWidth of widths) {
        if (nextWidth <= width) continue;
        const changes = [{ op: 'replace', path: '/meta/viewBox', value: [nextWidth, height] }];
        if (tryRepair(widthProblems, 'optional-viewbox-width', changes,
          'If the authored canvas width is flexible, ', verifyHeightRepair)) return true;
      }
    }
  }
  if (Array.isArray(viewBox) && result.requiredHeight > viewBox[1] && heightProblems.length
    && heightProblems.length === errors.length
    && (result.exceedsTimelineHeight || heightProblems.some(({ code }) => code === 'legend/vertical-overflow'))) {
    const changes = [{ op: 'replace', path: '/meta/viewBox', value: [viewBox[0], result.requiredHeight] }];
    if (tryRepair(heightProblems, 'optional-viewbox-height', changes,
      'If the authored canvas height is flexible, ', verifyHeightRepair)) return true;
  }

  const overflow = errors.filter(({ code }) =>
    code === 'sequence/participant-label-overflow' || code === 'sequence/participant-sublabel-overflow');
  return sequence.meta?.column_fit === 'fixed' && overflow.length > 0
    && tryRepair(overflow, 'optional-column-fit',
      [{ op: 'replace', path: '/meta/column_fit', value: 'spread' }], 'If the authored column fit is flexible, ');
}

function addReferenceRepairs(sequence, diagnostics, verifyReference) {
  if (!diagnostics.some(({ code }) => code === 'sequence/unknown-endpoint' || code === 'sequence/unknown-activation-participant')) return;
  const search = endpointReferenceSearch(sequence, 'participants');
  const { ids, repairSearchSkipped } = search;
  const reference = ({ code, evidence }) => ({
    id: code === 'sequence/unknown-endpoint' ? evidence.unknownNodeId
      : code === 'sequence/unknown-activation-participant' ? evidence.unknownParticipantId : undefined,
    verifiedEvidence: code === 'sequence/unknown-endpoint' ? id => ({ verifiedNodeId: id }) : undefined,
  });
  const skipVerify = groupedReferenceDiagnostics(diagnostics, reference);

  const participantOrder = new Map(ids.map((id, index) => [id, index]));
  addEndpointReferenceRepairs(diagnostics, {
    diagramType: 'sequence', ...search, verifyReference, skipVerify,
    rank(eligible, { otherId }) {
      const anchor = participantOrder.get(otherId) ?? 0;
      return eligible.sort((a, b) => Math.abs(participantOrder.get(a) - anchor) - Math.abs(participantOrder.get(b) - anchor));
    },
  });
  for (const diagnostic of diagnostics) {
    if (diagnostic.code !== 'sequence/unknown-activation-participant') continue;
    const { subject: { path }, evidence } = diagnostic;
    diagnostic.supportedFixes ??= ['Check the source for the intended participant before replacing this activation reference.'];
    if (repairSearchSkipped) {
      evidence.repairSearchSkipped = repairSearchSkipped;
      continue;
    }
    const index = Number(path.split('/')[2]);
    const candidates = ids.filter(id => oneEditAway(evidence.unknownParticipantId, id));
    evidence.candidates = candidates;
    if (candidates.length > 1) {
      diagnostic.supportedFixes = [`Check the source to distinguish the declared ids ${candidates.map(id => JSON.stringify(id)).join(', ')}.`];
      continue;
    }
    const [id] = candidates;
    if (candidates.length === 1 && !skipVerify.has(diagnostic)
      && verifyReference(id, (candidate, value) => { candidate.activations[index].participant = value; })) {
      evidence.verifiedParticipantId = id;
      diagnostic.supportedFixes = [`if ${JSON.stringify(id)} is the intended participant in the source, set ${path} to ${JSON.stringify(id)}`];
    }
  }
  addReferenceBundles(sequence, 'participants', diagnostics, {
    role: 'participant', verifiedField: 'verifiedParticipantId', verifyReference, reference,
    // Correct misspellings without changing an inter-participant message into a loop.
    valid: (candidate, edits) => edits.every(({ path }) => {
      const [, collection, index] = path.split('/');
      if (collection !== 'messages') return true;
      const { from, to } = candidate.messages[index];
      const original = sequence.messages[index];
      return from !== to || original.from === original.to;
    }),
  });
}

function addVerifiedSchedule(sequence, diagnostics, {
  proposeSchedule, canShareScheduleRow, getNoteRects, hitsNewHeader, layout, hasVisibleLegend: initialHasVisibleLegend, renderUncheckedSvg,
}, { template, sourceEvidence, qualityProfile }) {
  const rows = groupScheduleRows(sequence.messages, canShareScheduleRow);
  const segments = asArray(sequence.segments);
  const originalNotes = segments.length ? getNoteRects() : [];
  let originalNoteBorderKeys;
  const noteBorderKey = ({ subject, evidence }) => `${subject.path}:${evidence.segment.path}`;
  const checkArtifact = (diagram, svg) => checkRenderOutputHtml(renderDiagramHtml({
    template, diagramType: 'sequence',
    meta: qualityProfile ? { ...diagram.meta, quality_profile: qualityProfile } : diagram.meta,
    cards: diagram.cards, sourceEvidence, diagram, svg,
  }));

  function verify(candidate) {
    for (let i = 1; i < candidate.messages.length; i++) {
      const gap = candidate.messages[i].y - candidate.messages[i - 1].y;
      if (gap < 0 || (gap === 0 && sequence.messages[i - 1].y < sequence.messages[i].y)) return {};
    }
    const result = evaluateSequence(candidate, { qualityProfile });
    if (initialHasVisibleLegend && !result.hasVisibleLegend) return { heightLimited: true };
    if (!result.svg) {
      const heightLimited = result.exceedsTimelineHeight
        || result.error.archifyDiagnostics.some(({ code }) => code === 'legend/vertical-overflow');
      return { heightLimited };
    }
    for (const collection of ['segments', 'activations']) {
      for (const [index, original] of asArray(sequence[collection]).entries()) {
        const moved = candidate[collection][index];
        // Some authored frames extend past the lifelines. Keep repairs within
        // the canvas and protect each edge that was inside the timeline.
        if (moved.from < 0 || (original.from >= layout.lifelineTop && moved.from < result.layout.lifelineTop)) return {};
        if (moved.to > result.viewBox[1] || (original.to <= layout.lifelineBottom && moved.to > result.layout.lifelineBottom)) {
          return { heightLimited: true };
        }
      }
    }
    if (segments.some((_, i) => hitsNewHeader(i, result.segmentLabelBox(candidate.segments[i])))) return {};
    const candidateNotes = segments.length ? result.getNoteRects() : [];
    if (!sequence.messages.every((message, i) =>
      preservesMessageRegions(sequence, message, candidate.messages[i], originalNotes[i], candidateNotes[i], candidate))) return {};
    const checked = checkArtifact(candidate, result.svg);
    if (!checked.ok || checked.composition.issues.length) return {};
    const noteBorders = checked.composition.sequenceNoteBorders ?? [];
    if (noteBorders.length) {
      // Compare the same artifact measurements even when the original failed layout validation.
      originalNoteBorderKeys ??= new Set(
        (checkArtifact(sequence, renderUncheckedSvg()).composition.sequenceNoteBorders ?? []).map(noteBorderKey),
      );
      if (noteBorders.some(border => !originalNoteBorderKeys.has(noteBorderKey(border)))) return {};
    }
    return { ok: true };
  }

  const preferredRowGap = 8;
  let verifiedSingleEdit = false;
  const checkedFixes = new Map();
  for (const diagnostic of diagnostics) {
    diagnostic.supportedFixes = diagnostic.supportedFixes.filter(fix => {
      const edit = /^set \/messages\/(\d+)\/y to (\d+)$/.exec(fix);
      if (!edit) return true;
      if (!checkedFixes.has(fix)) {
        const [, index, y] = edit;
        const messages = sequence.messages.map((message, i) => i === Number(index) ? { ...message, y: Number(y) } : message);
        const keepsOrder = rows?.every(row => row.every(i => messages[i].y === messages[row[0]].y))
          && messages.every((message, i) => i === 0
            || message.y - messages[i - 1].y >= minimumRowGap(sequence.messages[i].y - sequence.messages[i - 1].y, preferredRowGap));
        checkedFixes.set(fix, keepsOrder && verify({ ...sequence, messages }).ok === true);
      }
      const verified = checkedFixes.get(fix);
      verifiedSingleEdit ||= verified;
      return verified;
    });
  }
  if (verifiedSingleEdit || !rows) return;

  const primary = diagnostics[0];
  function recordRepair(changes) {
    primary.evidence.verifiedRepair = { kind: 'optional-vertical-schedule', scope: 'complete-sequence-compile', changes };
  }

  // Only a complete one-edge repair can replace the joint schedule.
  const border = diagnostics.find(d => d.code === 'sequence/segment-message-border-run' && d.supportedFixes.length);
  if (border) {
    const { index, path } = border.subject;
    const { messageY, edge, borderY } = border.evidence;
    const { value } = clearSegmentEdge(messageY, edge, borderY);
    const frames = segments.map((frame, i) => i === index ? { ...frame, [edge]: value } : frame);
    if (verify({ ...sequence, segments: frames }).ok) return recordRepair([{ op: 'replace', path, value }]);
  }

  // No vertical edit alone can fix a canvas that already exceeds the Reader.
  // Only offer a combined change after checking it against the original scene.
  const viewBox = sequence.meta?.viewBox;
  if (qualityProfile === 'showcase' && viewBox && canProbeSceneRepairs(sequence, { template })
    && diagnostics.every(d => d.subject?.path)
    && predictedFixedWidthOverflow({ viewBoxWidth: viewBox[0], viewBoxHeight: viewBox[1] })) {
    const auto = { ...sequence, meta: { ...sequence.meta } };
    delete auto.meta.viewBox;
    const measured = evaluateSequence(auto, { qualityProfile });
    if (measured.error?.archifyDiagnostics.some(({ code }) => !VERTICAL_PROBLEMS.has(code))) return;
    const trial = measured.svg ? { candidate: auto, changes: [] }
      : measured.proposeSchedule(rows, preferredRowGap, originalNotes);
    if (trial && verify(trial.candidate).ok) {
      addVerifiedSceneRepair(sequence, diagnostics, {
        kind: 'optional-auto-canvas-schedule',
        condition: 'If the canvas and vertical positions are flexible, ',
        changes: [{ op: 'remove', path: '/meta/viewBox' }, ...trial.changes],
      });
    }
    return;
  }

  let proposal = proposeSchedule(rows, preferredRowGap);
  if (!proposal) return;
  let verified = verify(proposal.candidate);
  if (sequence.meta?.viewBox && verified.heightLimited) {
    proposal = proposeSchedule(rows, 1);
    if (!proposal) return;
    verified = verify(proposal.candidate);
  }
  if (!verified.ok) return;
  recordRepair(proposal.changes);
  const instructions = proposal.changes.length <= 8
    ? `set ${proposal.changes.map(({ path, value }) => `${path} to ${value}`).join(', ')} together`
    : 'run validate sequence <input> --json and apply all changes in evidence.verifiedRepair together';
  primary.supportedFixes.unshift(
    `if message and region y coordinates are flexible, ${instructions} to clear the crowding and preserve region membership`,
  );
}

export async function renderFile() {
  const runtime = rendererContext() ?? process;
  const { diagram, template, outPath, sourceEvidence, sourceWarnings } = await loadDiagramWithBrandMarks({
    rendererDir: path.dirname(fileURLToPath(import.meta.url)),
    diagramType: 'sequence',
    defaultExample: 'cache-miss-request.sequence.json',
  });
  const svg = renderSequence(diagram, {
    template, sourceEvidence, qualityProfile: rendererEnv().ARCHIFY_QUALITY_PROFILE || diagram.meta?.quality_profile,
  });
  if (runtime.argv.includes('--layout-json')) {
    runtime.stdout.write(JSON.stringify(layoutReportFromSvg(svg, 'sequence'), null, 2) + '\n');
  } else {
    writeDiagram({
      warnings: sourceWarnings,
      outPath, template, diagramType: 'sequence', meta: diagram.meta, svg, cards: diagram.cards, sourceEvidence, diagram,
      layoutReport: () => layoutReportFromSvg(svg, 'sequence'),
    });
  }
}

if (sameEntry(process.argv[1], fileURLToPath(import.meta.url)).status === 'match') {
  await renderFile();
}
