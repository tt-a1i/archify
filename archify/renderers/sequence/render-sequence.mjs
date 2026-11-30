import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { esc, renderDefinitions, renderSemanticSigil, textUnits } from '../shared/utils.mjs';
import { animateAttr, focusEdgeAttrs, focusNodeAttrs, focusNodeTitle, loadDiagramWithBrandMarks, renderDrilldownMark, resolveNodeDrilldowns, wrapSingleChildAnchor, writeDiagram, svgAccessibleText, svgRootAttrs } from '../shared/cli.mjs';
import { throwDiagnosticProblems } from '../shared/diagnostics.mjs';
import { legendFootprint, measureLegend, resolveLegend, renderLegend as renderResolvedLegend } from '../shared/legend.mjs';
import { componentFill, arrowClassMap, rectsOverlap, cleanFlowProblems, cleanCrossingProblems, cleanAmbiguousCorridorProblems, cleanBorderRunProblems, cleanRouteRhythmProblems, cleanLabelRouteClearanceProblems, cleanLabelCanvasContainmentProblems, polylinePath, routePointsValue, asArray, isFinitePoint, edgeLabelAccent } from '../shared/geometry.mjs';
import { availableNodeTextWidth, fittedNodeFontSize, minimumNodeTextWidth } from '../shared/text-fit.mjs';
import { brandLabelFitWidth, brandMetadataFor, brandTopRailProblem, renderBrandMark } from '../shared/brand-marks.mjs';
import { translateMessage as i18nText } from '../shared/i18n.mjs';
import { layoutReportFromSvg } from '../shared/layout-report.mjs';
import { changeEdgeAttrs, changeEdgeLabelExtraWidth, changeFrameAttrs, changeLegendEntries, changeMarkerDefinitions, changeMarkerFor, changeNodeAttrs, centredTextBox, changeReviewFor, reviewLegendEntries, frameChangeBadgePos, nodeChangeBadgePos, renderChangeBadge, renderChangeEdgePrefix, renderChangeLegendSwatch } from '../shared/change-marks.mjs';
import { DESKTOP_READER_DIAGRAM_WIDTH, MIN_PROJECTED_NODE_TEXT_PX, minimumReadableSourceTextPx } from '../shared/desktop-readability.mjs';

const participantTextFit = {
  sublabelPreferred: 7,
  sublabelMinimum: 6,
};

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const { diagram: sequence, template, outPath, sourceEvidence } = await loadDiagramWithBrandMarks({
  rendererDir: __dirname,
  diagramType: 'sequence',
  defaultExample: 'cache-miss-request.sequence.json'
});

const LEGEND_CATALOG = [
  { kind: 'emphasis', className: 'a-emphasis', marker: 'arrowhead-emphasis', strokeWidth: 1.8 },
  { kind: 'return', className: 'a-default', marker: 'arrowhead', dash: '3,5' },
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

function legendEntries() {
  const presentKinds = new Set(asArray(sequence.messages).map((message) => message.variant || 'default'));
  return [
    ...reviewLegendEntries(changeReview, resolveLegend(sequence.meta?.legend, LEGEND_CATALOG, presentKinds), sequence.meta?.legend),
    ...changeLegendEntries(changeReview, sequence.meta?.legend, sequence.meta.locale),
  ];
}

// The legend sits below the timeline content: the last message and its note,
// activation bars, and segment frames. Its block starts LEGEND_CONTENT_GAP
// below that content; from the block top to the canvas bottom a one-row legend
// needs LEGEND_BLOCK_HEIGHT (title glyphs, row, and the 54px baseline inset).
const LEGEND_CONTENT_GAP = 12;
const LEGEND_BLOCK_HEIGHT = 86;

// A renderer-sized spread canvas widens until every participant label fits,
// but never past the width where 7px sublabels would project below the
// desktop reading minimum; an inherently crowded row still fails below.
const spreadParticipantWidth = (canvasWidth) => Math.max(86,
  Math.min(190, Math.round((canvasWidth - 124) / Math.max(1, asArray(sequence.participants).length)) - 24));
function spreadColumnGeometry(canvasWidth, width = spreadParticipantWidth(canvasWidth)) {
  const count = Math.max(1, asArray(sequence.participants).length);
  const span = count * width + (count - 1) * 16;
  const margin = Math.max(40, Math.min(62, canvasWidth - 40 - span));
  return { width, margin, gap: count > 1 ? Math.max(width + 16, (canvasWidth - 40 - margin - width) / (count - 1)) : 108 };
}
const selfMessageLayout = {
  minimumWidth: 56,
  labelPadding: 15,
  height: 42,
  canvasMargin: 40,
  lifelineClearance: 18,
};

function messageLabelWidth(message) {
  const unitWidth = sequence.meta?.quality_profile === 'showcase' ? 6.6 : 5.2;
  return Math.max(34, textUnits(message.label) * unitWidth + 12) + changeEdgeLabelExtraWidth(message);
}

// Also used while choosing an automatic width, before final columns exist.
function selfMessageGeometry(message, cx, index, count) {
  const direction = count > 1 && index === count - 1 ? -1 : 1;
  const start = cx + direction * 7;
  const outer = cx + direction * Math.max(selfMessageLayout.minimumWidth,
    messageLabelWidth(message) + selfMessageLayout.labelPadding);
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

// Evaluate the same spread coordinates and full masks used by the renderer;
// short participant names alone do not imply a compact timeline will fit.
function timelineLabelsFit(canvasWidth) {
  const { width, margin, gap } = spreadColumnGeometry(canvasWidth);
  const centers = new Map(asArray(sequence.participants).map((participant, index) => [participant.id, margin + width / 2 + index * gap]));
  return asArray(sequence.messages).every((message) => {
    if (!centers.has(message.from) || !centers.has(message.to)) return true;
    if (message.from === message.to) {
      const list = asArray(sequence.participants);
      const index = list.findIndex((participant) => participant.id === message.from);
      const geometry = selfMessageGeometry(message, centers.get(message.from), index, list.length);
      const neighbour = list[index + geometry.direction];
      const boundary = selfMessageBoundary(
        neighbour ? centers.get(neighbour.id) : null, geometry.direction, canvasWidth);
      return geometry.direction * (geometry.outer - boundary) <= 0.0001;
    }
    const center = (centers.get(message.from) + centers.get(message.to)) / 2;
    const halfWidth = messageLabelWidth(message) / 2;
    return center - halfWidth >= 0 && center + halfWidth <= canvasWidth;
  }) && asArray(sequence.segments).every((segment) => 56 + Math.max(42, textUnits(segment.label) * 5.2 + 14) <= canvasWidth - 48);
}
const readableCanvasWidth = Math.floor(DESKTOP_READER_DIAGRAM_WIDTH * participantTextFit.sublabelPreferred / MIN_PROJECTED_NODE_TEXT_PX);
function automaticCanvasWidth() {
  const participantsFit = (width) => asArray(sequence.participants).every((participant) => (
    textUnits(participant.label) * 6.8 <= width + 6
    && (!participant.sublabel || minimumNodeTextWidth(participant.sublabel, participantTextFit.sublabelMinimum) <= availableNodeTextWidth(width))
  ));
  const count = Math.max(1, asArray(sequence.participants).length);
  const columnFitMode = sequence.meta?.column_fit || 'spread';
  if (columnFitMode !== 'spread') return 920;
  if (participantsFit(spreadParticipantWidth(920))) {
    // Few-participant automatic canvases: keep readable box sizes but drop the
    // empty gutters a 920px spread leaves beside 2–3 lifelines. Authored
    // viewBoxes and the widen-for-labels path below are unchanged.
    if (count <= 3) {
      for (const candidate of [560, 640, 720, 800, 920]) {
        const box = spreadParticipantWidth(candidate);
        const span = count * box + (count - 1) * 16;
        if (box >= 86 && participantsFit(box) && candidate - 80 >= span && timelineLabelsFit(candidate)) return candidate;
      }
    }
    return 920;
  }
  const needed = Math.max(...asArray(sequence.participants).map((participant) => Math.max(
    textUnits(participant.label) * 6.8 - 6,
    participant.sublabel ? minimumNodeTextWidth(participant.sublabel, participantTextFit.sublabelPreferred) + 86 - availableNodeTextWidth(86) : 0,
  )));
  return Math.min(readableCanvasWidth, Math.max(920, Math.ceil((Math.min(190, needed) + 25) * count + 124)));
}
const automaticWidth = sequence.meta?.viewBox ? null : automaticCanvasWidth();

// Column geometry depends only on the canvas width, which is known before the
// automatic height is: notes wrap inside lane gaps, and their wrapped height
// feeds that automatic height.
// `column_fit: "spread"` widens the lanes with the viewBox instead of keeping
// the fixed 108px gap, so a wide canvas gains column distance and label room
// rather than dead space on the right. Spread is the default on both automatic
// and authored canvases; explicit fixed retains historical coordinates.
const canvasWidth = sequence.meta?.viewBox?.[0] ?? automaticWidth;
const columnFit = sequence.meta?.column_fit || 'spread';
const participantCount = Math.max(1, asArray(sequence.participants).length);
// Resolve the actual final-canvas text floor before choosing header geometry.
// Notes and automatic height must use the resulting column gaps below.
const readableMessages = sequence.meta?.quality_profile === 'showcase';
const messageLabelHeight = readableMessages ? 18 : 16;
const readableAutomaticSublabel = readableMessages && automaticWidth !== null && columnFit === 'spread';
const readableSublabelMinimum = readableAutomaticSublabel
  ? Math.max(participantTextFit.sublabelMinimum, Math.ceil(minimumReadableSourceTextPx(canvasWidth) * 10) / 10)
  : participantTextFit.sublabelMinimum;
const readableSublabelPreferred = Math.max(participantTextFit.sublabelPreferred, readableSublabelMinimum);

function participantSpreadGeometry() {
  const nominal = spreadColumnGeometry(canvasWidth);
  const participants = asArray(sequence.participants);
  // Preserve every already-fitting row and all authored/fixed geometry. Only
  // a failed primary label opens this bounded use of spare horizontal room.
  if (automaticWidth === null || columnFit !== 'spread'
    || !participants.some((participant) => textUnits(participant.label) * 6.8 > nominal.width + 6)) return nominal;
  const required = Math.ceil(Math.max(nominal.width, ...participants.map((participant) => Math.max(
    textUnits(participant.label) * 6.8 - 6,
    participant.sublabel ? minimumNodeTextWidth(participant.sublabel, readableSublabelMinimum)
      + nominal.width - availableNodeTextWidth(nominal.width) : 0,
  ))));
  const capacity = Math.floor(Math.min(190, (canvasWidth - 80 - (participantCount - 1) * 16) / participantCount));
  // Keep the existing real failures if ordinary text or the brand rail cannot
  // fit the minimum candidate. Do not clamp a demand into infeasible geometry.
  if (required > capacity || participants.some((participant) => brandTopRailProblem(participant, required, 8, 'Participant'))) return nominal;
  return spreadColumnGeometry(canvasWidth, required);
}

const preferredSideMargin = 62;
const spreadGeometry = participantSpreadGeometry();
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
const participantIndexById = new Map(asArray(sequence.participants).map((participant, index) => [participant.id, index]));

function participantX(index) {
  return leftX + index * colGap;
}

function messageGeometry(message) {
  const fromIndex = participantIndexById.get(message.from);
  const toIndex = participantIndexById.get(message.to);
  if (fromIndex === undefined || toIndex === undefined || typeof message.y !== 'number') return null;
  const from = participantX(fromIndex);
  const to = participantX(toIndex);
  if (message.from === message.to) return selfMessageGeometry(message, from, fromIndex, participantCount);
  const direction = to > from ? 1 : -1;
  const start = from + direction * 7;
  const end = to - direction * 7;
  return { self: false, start, end, center: (start + end) / 2,
    points: [[start, message.y], [end, message.y]] };
}

function messageBottom(message) {
  return message.y + (message.from === message.to ? selfMessageLayout.height : 0);
}

function messageArrowYs(message) {
  return message.from === message.to ? [message.y, messageBottom(message)] : [message.y];
}

const PHASE_ARROW_CLEARANCE = 4;

function phaseBorderCrowdsArrow(border, arrowY) {
  // Compare the same bounds that repair uses, including fractional coordinates.
  return border > arrowY - PHASE_ARROW_CLEARANCE && border < arrowY + PHASE_ARROW_CLEARANCE;
}

function clearPhaseBorderY(boundaryArrowY, sortedArrowYs, direction) {
  const clearOf = (arrowY) => arrowY + direction * PHASE_ARROW_CLEARANCE;
  // Walk in the same direction as the repair, including any newly crowded arrows.
  let y = clearOf(boundaryArrowY);
  const start = direction > 0 ? 0 : sortedArrowYs.length - 1;
  for (let index = start; index >= 0 && index < sortedArrowYs.length; index += direction) {
    const arrowY = sortedArrowYs[index];
    if (phaseBorderCrowdsArrow(y, arrowY)) y = clearOf(arrowY);
  }
  return y;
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

// A note wraps inside one gap between neighbouring lifelines, so it never
// crosses an unrelated lifeline or activation bar (#676). Every character
// stays visible, including in image exports: long unbroken text (a URL or
// path) breaks after its punctuation, otherwise at any character.
// Notes read at 8.5px, above the reader's 7.5px legibility floor, when every
// note keeps its original line count or better and still clears the later
// messages it cleared at 7px in showcase. Otherwise all notes stay at 7px.
const NOTE_FONT_SIZE = 8.5;
const NOTE_FALLBACK_FONT_SIZE = 7;
// The line advance and first baseline keep their original values, so a note's
// vertical footprint (message.y + 22 per line set) never changes with its size.
const NOTE_LINE_HEIGHT = NOTE_FALLBACK_FONT_SIZE + 4;
const NOTE_BASELINE_OFFSET = 18;
// The first line keeps its original position: 12px past the arrow start,
// which sits 7px from the lifeline.
const NOTE_ARROW_INSET = 7;
const NOTE_TEXT_INSET = 12;
// Activation bars reach 5px past a lifeline; keep 6px of air beyond them.
const NOTE_LIFELINE_CLEARANCE = 11;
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

// Index after the last punctuation break in `piece`, or its full length.
function noteBreakIndex(piece) {
  for (let index = piece.length - 1; index > 0; index -= 1) {
    if (NOTE_BREAK_AFTER.has(piece[index - 1])) return index;
  }
  return piece.length;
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
    for (const { segment } of noteSegmenter.segment(word)) {
      while (piece && noteTextWidth(piece + segment, fontSize) > width) {
        const cut = noteBreakIndex(piece);
        lines.push(piece.slice(0, cut));
        piece = piece.slice(cut);
      }
      piece += segment;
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

function measureNote(message, geometry, fontSize) {
  const lines = noteLines(message.note, geometry.maxWidth, fontSize);
  const baseline = messageBottom(message) + NOTE_BASELINE_OFFSET;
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
    bottom: baseline + 4 + (lines.length - 1) * NOTE_LINE_HEIGHT,
  };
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
      y: layout.baseline + index * NOTE_LINE_HEIGHT,
      width: rowWidth,
      height: NOTE_LINE_HEIGHT,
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

const noteFontSize = selectNoteFontSize();

function noteLayout(message) {
  if (noteLayouts.has(message)) return noteLayouts.get(message);
  const geometry = noteGeometry(message);
  const result = geometry ? measureNote(message, geometry, noteFontSize) : null;
  noteLayouts.set(message, result);
  return result;
}

const contentBottom = Math.max(
  0,
  ...asArray(sequence.messages).map((message) => (message.note
    ? noteLayout(message)?.bottom ?? messageBottom(message) + 22
    : messageBottom(message) + 6)),
  ...asArray(sequence.activations).map((activation) => activation.to),
  ...asArray(sequence.segments).map((segment) => segment.to),
);
function legendRequiredHeight(width) {
  const entries = legendEntries();
  if (!entries.length) return 0;
  return Math.ceil(contentBottom + LEGEND_CONTENT_GAP + LEGEND_BLOCK_HEIGHT
    + legendFootprint(entries, { width: width - 80 }).extraHeight);
}
// A renderer-sized canvas grows to keep the legend clear of late messages and
// shrinks when the timeline is short. Keep a readable minimum band (lifelineTop
// 142 + 120px timeline + 65px footer = 327); honor authored canvases below.
const SEQUENCE_MIN_AUTO_HEIGHT = 327;
// Timeline clearance is independent of legend visibility. Messages need 18px
// before the lifeline bottom; notes, activations and frames need their footer.
const timelineRequiredHeight = Math.max(contentBottom + 65,
  ...asArray(sequence.messages).map((message) => messageBottom(message) + 18 + 65));
const automaticHeight = Math.max(SEQUENCE_MIN_AUTO_HEIGHT, timelineRequiredHeight, legendRequiredHeight(automaticWidth));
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
  participantH: 60,
  participantLabelY: 29,
  participantSingleLabelY: 34,
  participantSublabelY: 43,
  lifelineTop: 142,
  lifelineBottom: viewBox[1] - 65,
  legendY: viewBox[1] - 54,
  leftX,
  colGap,
};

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


function messageLabelBox(message, relationIndex = null) {
  const geometry = messageGeometry(message);
  if (!geometry) return null;
  const width = messageLabelWidth(message);
  return {
    relation: message,
    relationIndex,
    label: message.label,
    x: geometry.center - width / 2,
    y: message.y - 20,
    width,
    height: messageLabelHeight,
  };
}

function messageRouteBox(message) {
  const geometry = messageGeometry(message);
  if (!geometry) return null;
  const xs = geometry.points.map(([x]) => x);
  return {
    x: Math.min(...xs) - (geometry.self ? 2 : 0),
    y: message.y - 2,
    width: Math.max(...xs) - Math.min(...xs) + (geometry.self ? 4 : 0),
    height: messageBottom(message) - message.y + 4,
  };
}

// Message labels, routes and notes a segment label must not cover, with the
// source path of each so a failure can name what it hides.
function segmentLabelOccupants() {
  return asArray(sequence.messages).flatMap((message, messageIndex) => [
    { kind: 'message label', path: `/messages/${messageIndex}/label`, message, rect: messageLabelBox(message) },
    { kind: 'message route', path: `/messages/${messageIndex}/y`, message, rect: messageRouteBox(message) },
    { kind: 'note', path: `/messages/${messageIndex}/note`, message, rect: noteRect(message) },
  ]).filter((occupant) => occupant.rect);
}

function legacySegmentLabelBox(segment, segments) {
  const labelW = Math.max(42, textUnits(segment.label) * 5.2 + 14);
  const occupied = segmentLabelOccupants();
  const label = { x: 56, y: segment.from - 22, width: labelW, height: 18 };
  for (let attempt = 0; attempt < 4; attempt += 1) {
    if (!occupied.some(({ rect }) => rectsOverlap(label, rect, 2))) break;
    label.y -= 22;
  }
  if (!segmentLabelMisplaced(label, segment, segments)) return label;
  // Abutting segments can leave no room on the border: the badge climbed
  // behind the participant headers or into the previous segment, where it
  // names the wrong phase. Its own frame's top-left corner, clear of messages,
  // names the right one.
  // Another segment's title normally sits on that segment's own top border,
  // so its strip is taken too.
  const otherTitles = segments.filter((other) => other !== segment)
    .map((other) => ({ x: 56, y: other.from - 22, width: Math.max(42, textUnits(other.label) * 5.2 + 14), height: 18 }));
  const inside = { x: 56, y: segment.from + 4, width: labelW, height: 18 };
  for (let attempt = 0; attempt < 4 && inside.y + inside.height <= segment.to - 2; attempt += 1) {
    if (!segmentLabelMisplaced(inside, segment, segments)
      && ![...occupied.map(({ rect }) => rect), ...otherTitles, ...participants.values()].some((rect) => rectsOverlap(inside, rect, 2))) return inside;
    inside.y += 22;
  }
  return label;
}

function segmentLabelBox(segment, segments = asArray(sequence.segments)) {
  const label = legacySegmentLabelBox(segment, segments);
  const headers = [...participants.values()];
  const coveredHeaders = headers.filter((header) => rectsOverlap(label, header, 0));
  if (!coveredHeaders.length || label.y + label.height > segment.from) return label;

  const others = segments.filter((other) => other !== segment);
  // Only the unique first, non-overlapping phase gets this local adjustment.
  // Nested phases keep their authored bounds and the existing title policy.
  if (others.some((other) => other.from <= segment.from
    || (other.from < segment.to && other.to > segment.from))) return label;

  const candidate = { ...label, y: Math.max(...coveredHeaders.map((header) => header.y + header.height)) + 2 };
  const bottom = candidate.y + candidate.height;
  // The badge must still touch its own top border, before the first message;
  // moving it deep into the phase would name the wrong part of the timeline.
  if (candidate.y > segment.from || bottom < segment.from || bottom > segment.to - 2) return label;

  const obstacles = [
    ...segmentLabelOccupants().map(({ rect }) => rect),
    ...headers,
    // Use actual legacy placements: another title may have climbed above its
    // nominal slot. Calling the unchanged helper keeps this non-recursive.
    ...others.map((other) => legacySegmentLabelBox(other, segments)),
  ];
  if (!obstacles.some((rect) => rectsOverlap(candidate, rect, 2))) return candidate;

  // Only this blocked header-clear strip gains a horizontal fallback. Keep
  // successful legacy placements intact, including their activation policy.
  const fallbackObstacles = [
    ...obstacles,
    ...asArray(sequence.activations).flatMap((activation) => {
      const participant = participants.get(activation.participant);
      return participant ? [{
        x: participant.cx - 5, y: activation.from,
        width: 10, height: activation.to - activation.from,
      }] : [];
    }),
  ];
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
    const shifted = { ...candidate, x };
    if (!fallbackObstacles.some((rect) => rectsOverlap(shifted, rect, 2))) return shifted;
  }
  return label;
}

// Whether moving one message to `y` keeps it readable: inside the timeline,
// 28px from messages sharing its horizontal span, and clear of every other
// label, route and note, while preserving the authored timeline order.
function messageFitsAt(messageIndex, y) {
  const messages = asArray(sequence.messages);
  const original = messages[messageIndex];
  if (y < layout.lifelineTop + 18) return false;
  // An automatic canvas recalculates its height after this edit; an authored
  // canvas must still fit the suggested position without a second repair.
  if (sequence.meta?.viewBox && y > messageMaximumY(original)) return false;
  const moved = { ...original, y };
  // Keep both horizontal legs clear of phase borders, as validation requires.
  const arrowYs = messageArrowYs(moved);
  if (asArray(sequence.segments).some((segment) =>
    [segment.from, segment.to].some((border) =>
      arrowYs.some((arrowY) => phaseBorderCrowdsArrow(border, arrowY))
    )
  )) return false;
  const [left, right] = messageSpan(moved);
  if (sequence.meta?.viewBox && noteLayout(moved)?.bottom > layout.lifelineBottom + 20) return false;
  const movedRects = [messageLabelBox(moved), messageRouteBox(moved), noteRect(moved)].filter(Boolean);
  return messages.every((other, otherIndex) => {
    if (otherIndex === messageIndex || typeof other.y !== 'number') return true;
    if (Math.sign(y - other.y) !== Math.sign(original.y - other.y)) return false;
    const [otherLeft, otherRight] = messageSpan(other);
    const separation = y >= other.y ? y - messageBottom(other) : other.y - messageBottom(moved);
    if (separation < 28 && left < otherRight && otherLeft < right) return false;
    const otherRects = [messageLabelBox(other), messageRouteBox(other), noteRect(other)].filter(Boolean);
    return !movedRects.some((rect) => otherRects.some((otherRect) => rectsOverlap(rect, otherRect, 2)));
  });
}

// The first occupant the segment label still covers after its upward steps.
function segmentLabelBlocker(segment) {
  const label = segmentLabelBox(segment);
  return segmentLabelOccupants().find(({ rect }) => rectsOverlap(label, rect, 2)) || null;
}

// A badge on its frame's top border is the intended title. It stops naming
// that frame once it hides mostly behind the participant headers, or once
// message labels pushed it up into another segment.
function segmentLabelMisplaced(label, segment, segments) {
  const half = label.height / 2;
  if (layout.topY + layout.participantH - label.y > half) return true;
  if (label.y >= segment.from - 22) return false;
  return segments.some((other) => other !== segment
    && Math.min(label.y + label.height, other.to) - Math.max(label.y, other.from) > half);
}

function phaseBorderFits(segments, segmentIndex, edge, y) {
  const moved = { ...segments[segmentIndex], [edge]: y };
  if (moved.from < layout.topY || moved.to > layout.lifelineBottom + 20 || moved.from >= moved.to) return false;
  // A new boundary can reposition titles in adjacent phases as well.
  const proposed = segments.map((segment, index) => index === segmentIndex ? moved : segment);
  const labels = proposed.map((segment) => segmentLabelBox(segment, proposed));
  const occupants = segmentLabelOccupants();
  return labels.every((label, index) =>
    !occupants.some(({ rect }) => rectsOverlap(label, rect, 2))
    && !labels.slice(index + 1).some((other) => rectsOverlap(label, other, 0))
  );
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
  if (participants.size !== asArray(sequence.participants).length) problems.push('Participant ids must be unique.');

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
    const estLabelW = textUnits(participant.label) * 6.8;
    if (estLabelW > layout.participantW + 6) {
      const message = automaticWidth
        ? `Label "${participant.label}" (~${Math.round(estLabelW)}px) is wider than component "${participant.id}" — shorten it to at most ${Math.floor((layout.participantW + 6) / 6.8)} text units (CJK counts 2; ${participantBoxWidthNote}).`
        : `Label "${participant.label}" (~${Math.round(estLabelW)}px) is wider than component "${participant.id}" (${layout.participantW}px) — shorten the label or widen the participant box.`;
      participantProblem('label', message, { text: participant.label, requiredWidth: estLabelW, availableWidth: layout.participantW + 6 },
        ['shorten the participant label while preserving its role', ...(columnFit === 'fixed' ? ['set meta.column_fit to "spread" if fixed coordinates are not required'] : [])]);
    }
    const brandRailProblem = brandTopRailProblem(participant, layout.participantW, 8, 'Participant');
    if (brandRailProblem) problems.push(brandRailProblem);
    // sublabel renders as a single unwrapped <text>; shrink-to-fit handles the
    // ordinary case, this rejects what it cannot rescue.
    if (participant.sublabel) {
      const availableTextW = availableNodeTextWidth(layout.participantW);
      const minimumW = minimumNodeTextWidth(participant.sublabel, readableSublabelMinimum);
      if (minimumW > availableTextW) {
        const minimumDescription = readableAutomaticSublabel
          ? `${readableSublabelMinimum}px minimum that stays readable on this ${viewBox[0]}px canvas`
          : `${readableSublabelMinimum}px legible minimum`;
        const message = `Sublabel "${participant.sublabel}" needs ~${Math.ceil(minimumW)}px at the ${minimumDescription}, but participant "${participant.id}" provides ${availableTextW}px — shorten the sublabel (${participantBoxWidthNote}).`;
        participantProblem('sublabel', message, { text: participant.sublabel, requiredWidth: minimumW, availableWidth: availableTextW, minimumFontPx: readableSublabelMinimum },
          ['shorten the participant sublabel while preserving its role or protocol; move supplementary detail into a card', ...(columnFit === 'fixed' ? ['set meta.column_fit to "spread" if fixed coordinates are not required'] : [])]);
      }
    }
  }

  const messageList = asArray(sequence.messages);
  const participantList = asArray(sequence.participants);
  const participantOrder = new Map(participantList.map((p, index) => [p.id, index]));
  for (const message of messageList) {
    const messageIndex = messageList.indexOf(message);
    for (const [field, endpoint] of [['from', 'source'], ['to', 'target']]) {
      if (participants.has(message[field])) continue;
      const problem = `Message "${message.label}" references unknown ${endpoint} "${message[field]}".`;
      const otherField = field === 'from' ? 'to' : 'from';
      const anchorOrder = participantOrder.get(message[otherField]) ?? 0;
      const candidates = [...participantOrder.keys()]
        .filter((id) => id !== message[otherField])
        .sort((a, b) => Math.abs(participantOrder.get(a) - anchorOrder) - Math.abs(participantOrder.get(b) - anchorOrder));
      diagnostics.push({
        code: 'sequence/unknown-endpoint', severity: 'error', message: problem,
        subject: {
          diagramType: 'sequence',
          message: message.label ?? null,
          path: `/messages/${messageIndex}/${field}`,
          from: message.from,
          to: message.to,
        },
        evidence: { endpoint, unknownNodeId: message[field], availableNodeIds: candidates },
        supportedFixes: candidates.slice(0, 3).map((id) => `set /messages/${messageIndex}/${field} to verified node id "${id}"`),
      });
      problems.push(problem);
    }
    if (typeof message.y !== 'number') problems.push(`Message "${message.label}" must provide a numeric y.`);
    const maximumY = messageMaximumY(message);
    if (message.y < layout.lifelineTop + 18 || message.y > maximumY) {
      const problem = `Message "${message.label}" sits outside the readable timeline — keep y between ${layout.lifelineTop + 18} and ${maximumY}${message.from === message.to ? ' so its self-call loop stays inside the lifeline' : ''}.`;
      problems.push(problem);
      if (message.from === message.to) {
        const requiredHeight = Math.ceil(Math.max(messageBottom(message) + 69,
          (noteLayout(message)?.bottom ?? 0) + 45, legendRequiredHeight(viewBox[0])));
        diagnostics.push({
          code: 'sequence/self-message-timeline', severity: 'error', message: problem,
          subject: { diagramType: 'sequence', path: `/messages/${messageIndex}/y`, from: message.from, to: message.to },
          evidence: { y: message.y, minimumY: layout.lifelineTop + 18, maximumY, loopHeight: selfMessageLayout.height,
            ...(message.y > maximumY ? { requiredViewBoxHeight: requiredHeight } : {}) },
          supportedFixes: message.y > maximumY ? [`set /meta/viewBox/1 to ${requiredHeight}`] : [],
        });
      }
    }
    if (participants.has(message.from) && participants.has(message.to)) {
      if (message.from === message.to) {
        const geometry = messageGeometry(message);
        const index = participantOrder.get(message.from);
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
    profile: sequence.meta?.quality_profile,
    routeHint: 'separate the message y values; lifeline crossings remain allowed'
  }));
  problems.push(...cleanAmbiguousCorridorProblems({
    relations: sequence.messages,
    endpointIds: new Set(participants.keys()),
    pathFor: messagePath,
    diagramType: 'sequence',
    relationCollection: 'messages',
    profile: sequence.meta?.quality_profile,
    routeHint: 'separate the message y values so unrelated messages do not visually merge'
  }));
  problems.push(...cleanBorderRunProblems({
    relations: sequence.messages,
    endpointIds: new Set(participants.keys()),
    frames: compositionFrames,
    pathFor: messagePath,
    diagramType: 'sequence',
    relationCollection: 'messages',
    profile: sequence.meta?.quality_profile,
    routeHint: 'move the message y so it crosses a segment boundary perpendicularly or stays clearly inside the segment'
  }));
  problems.push(...cleanRouteRhythmProblems({
    relations: sequence.messages,
    endpointIds: new Set(participants.keys()),
    pathFor: messagePath,
    diagramType: 'sequence',
    relationCollection: 'messages',
    profile: sequence.meta?.quality_profile,
    routeHint: 'increase participant spacing or simplify message routing so every turn has room to read'
  }));

  // Vertical crowding only matters when the arrows share horizontal space;
  // disjoint arrows may legitimately run in parallel rows.
  const placed = asArray(sequence.messages)
    .filter((m) => participants.has(m.from) && participants.has(m.to))
    .map((m) => {
      const [x1, x2] = messageSpan(m);
      return { message: m, label: m.label, y: m.y, bottom: messageBottom(m), x1, x2 };
    })
    .sort((a, b) => a.y - b.y);
  for (let i = 0; i < placed.length; i += 1) {
    for (let j = i + 1; j < placed.length && placed[j].y - placed[i].bottom < 28; j += 1) {
      if (placed[i].x1 < placed[j].x2 && placed[j].x1 < placed[i].x2) {
        const self = placed[i].message.from === placed[i].message.to || placed[j].message.from === placed[j].message.to;
        const problem = self
          ? `Messages "${placed[i].label}" and "${placed[j].label}" crowd a self-call loop — leave at least 28px after the earlier route ends at y=${placed[i].bottom}, including room for the next label.`
          : `Messages "${placed[i].label}" and "${placed[j].label}" are less than 28px apart and share horizontal space — spread their y values.`;
        problems.push(problem);
        if (self) {
          const index = messageList.indexOf(placed[j].message);
          const requiredY = placed[i].bottom + 28;
          diagnostics.push({
            code: 'sequence/self-message-overlap', severity: 'error', message: problem,
            subject: { diagramType: 'sequence', path: `/messages/${index}/y`, from: placed[j].message.from, to: placed[j].message.to },
            evidence: { earlierMessage: placed[i].label, routeBottomY: placed[i].bottom, y: placed[j].y, requiredY },
            supportedFixes: messageFitsAt(index, requiredY) ? [`set /messages/${index}/y to ${requiredY}`] : [],
          });
        }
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
        problems.push(`Labels "${labelRects[i].label}" and "${labelRects[j].label}" overlap — spread their message y values or shorten the labels.`);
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
    profile: sequence.meta?.quality_profile,
    routeHint: 'spread the message y values, shorten the label, or reorder participants so the adjacent route stays visible'
  }));
  problems.push(...cleanLabelCanvasContainmentProblems({
    labels: labelRects,
    viewBox,
    diagramType: 'sequence',
    relationCollection: 'messages',
    profile: sequence.meta?.quality_profile,
    routeHint: 'shorten the label, reorder participants, or enlarge meta.viewBox',
  }));

  // A wrapped note keeps every character (#676), so a note that still reaches a
  // later message or the canvas bottom needs the diagram changed; authored y
  // values and viewBox stay as written. Showcase only, so standard keeps
  // accepting existing diagrams.
  const report = (problem, detail) => {
    problems.push(problem);
    diagnostics.push({ severity: 'error', message: problem, ...detail });
  };
  const bounds = (rect) => ({
    x: Math.round(rect.x * 10) / 10,
    y: Math.round(rect.y * 10) / 10,
    width: Math.round(rect.width * 10) / 10,
    height: Math.round(rect.height * 10) / 10,
  });
  if (readableMessages || messageList.some((message) => message.from === message.to && message.note)) {
    const messages = asArray(sequence.messages);
    const noteFloor = layout.lifelineBottom + 20;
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
        // A visible legend needs its own room below the note as well.
        const requiredHeight = Math.max(Math.ceil(viewBox[1] + note.bottom - noteFloor), legendRequiredHeight(viewBox[0]));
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
            : noteObstacles(other).find(([, rect]) => rect && rectsOverlap(ownRect, rect, 2));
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
        supportedFixes: messageFitsAt(blocker.index, requiredY) ? [`set ${blockerPath} to ${requiredY}`] : [],
      });
    });
  }

  const segments = asArray(sequence.segments);
  const phaseArrowYs = readableMessages && segments.length
    ? messageList.filter((message) => typeof message.y === 'number').flatMap(messageArrowYs).sort((a, b) => a - b)
    : [];
  segments.forEach((segment, segmentIndex) => {
    if (segment.to <= segment.from) {
      problems.push(`Segment "${segment.label}" has invalid y range (from ${segment.from} to ${segment.to}) — "to" must be greater than "from".`);
    }
    if (segment.from < layout.topY || segment.to > layout.lifelineBottom + 20) {
      problems.push(`Segment "${segment.label}" extends outside the canvas — keep its y range between ${layout.topY} and ${layout.lifelineBottom + 20}.`);
    }
    // A frame edge may pass behind a masked message label, but an edge that
    // runs along the arrow itself leaves the reader unable to tell which phase
    // the message belongs to.
    if (sequence.meta?.quality_profile === 'showcase') {
      for (const edge of ['from', 'to']) {
        const border = segment[edge];
        for (const [messageIndex, message] of messageList.entries()) {
          if (typeof message.y !== 'number') continue;
          const arrowY = messageArrowYs(message).find((y) => phaseBorderCrowdsArrow(border, y));
          if (arrowY === undefined) continue;
          const after = clearPhaseBorderY(messageBottom(message), phaseArrowYs, 1);
          const before = clearPhaseBorderY(message.y, phaseArrowYs, -1);
          const moves = [];
          if (phaseBorderFits(segments, segmentIndex, edge, after)) {
            moves.push(`to at least ${after} to leave the message above it`);
          }
          if (phaseBorderFits(segments, segmentIndex, edge, before)) {
            moves.push(`to at most ${before} to leave the message below it`);
          }
          const hint = moves.length ? `move the edge ${moves.join(', or ')}` : 'adjust the phase range to clear the message';
          const path = `/segments/${segmentIndex}/${edge}`;
          const problem = `Segment "${segment.label}" ${edge === 'from' ? 'top' : 'bottom'} edge at y ${border} runs along message "${message.label}" (arrow at y ${arrowY}) — ${hint}.`;
          problems.push(problem);
          diagnostics.push({
            code: 'sequence/segment-message-border-run', severity: 'error', message: problem,
            subject: { diagramType: 'sequence', collection: 'segments', index: segmentIndex, path },
            evidence: { segmentLabel: segment.label, edge, borderY: border, messageIndex, messageLabel: message.label, messageY: arrowY, minimumClearancePx: PHASE_ARROW_CLEARANCE },
            supportedFixes: moves.map((move) => `set ${path} ${move}`),
          });
        }
      }
    }
    const labelBox = segmentLabelBox(segment);
    for (const other of asArray(sequence.segments)) {
      if (other === segment || asArray(sequence.segments).indexOf(other) < asArray(sequence.segments).indexOf(segment)) continue;
      if (rectsOverlap(labelBox, segmentLabelBox(other), 0)) {
        problems.push(`Segment labels "${segment.label}" and "${other.label}" overlap — leave more room between the segments' messages near their shared border, or shorten a label.`);
      }
    }
    const availableWidth = Math.max(0, viewBox[0] - 48 - labelBox.x);
    if (labelBox.x + labelBox.width > viewBox[0] - 48) {
      const requiredWidth = Math.ceil(labelBox.x + labelBox.width + 48);
      problems.push(`Segment "${segment.label}" label (~${Math.round(labelBox.width)}px) exceeds the segment frame's available width (${availableWidth}px) — shorten the label or increase meta.viewBox[0] to at least ${requiredWidth}.`);
    }
    // Segment labels are drawn above messages and notes and step up to stay
    // clear of them; in showcase, a label left covering any of them fails.
    const covered = readableMessages ? segmentLabelBlocker(segment) : null;
    if (covered) {
      // Offer the nearest start whose label lands clear, inside the segment.
      let clearFrom = null;
      for (let distance = 1; distance <= 300 && clearFrom === null; distance += 1) {
        for (const candidate of [segment.from + distance, segment.from - distance]) {
          if (candidate < layout.topY || candidate >= segment.to) continue;
          if (!segmentLabelBlocker({ ...segment, from: candidate })) {
            clearFrom = candidate;
            break;
          }
        }
      }
      const fromPath = `/segments/${segmentIndex}/from`;
      report(`Segment "${segment.label}" label would cover the ${covered.kind} of message "${covered.message.label}" — move the segment start (from: ${segment.from}) or that message so they are further apart${covered.kind === 'note' ? ', or shorten the note' : ''}.`, {
        code: 'sequence/segment-label-overlap',
        subject: { diagramType: 'sequence', segment: segment.label ?? null, path: fromPath },
        evidence: {
          label: bounds(labelBox),
          attempts: 4,
          covered: { kind: covered.kind, message: covered.message.label ?? null, path: covered.path, bounds: bounds(covered.rect) },
        },
        supportedFixes: clearFrom === null ? [] : [`set ${fromPath} to ${clearFrom}`],
      });
    }
  });

  for (const activation of asArray(sequence.activations)) {
    if (!participants.has(activation.participant)) problems.push(`Activation references unknown participant "${activation.participant}".`);
    if (activation.to <= activation.from) problems.push(`Activation for "${activation.participant}" has invalid time range — "to" must be greater than "from".`);
  }

  const lastParticipant = asArray(sequence.participants)[asArray(sequence.participants).length - 1];
  if (lastParticipant && participants.get(lastParticipant.id).cx + layout.participantW / 2 > viewBox[0] - 40) {
    const requiredWidth = Math.ceil(participants.get(lastParticipant.id).cx + layout.participantW / 2 + 40);
    problems.push(`Participants exceed viewBox width — set meta.viewBox[0] to at least ${requiredWidth} or remove a participant.`);
  }

  // Showcase must not silently drop the implicit legend because late content
  // leaves no room for it; give the exact canvas height instead.
  const legendHeight = legendRequiredHeight(viewBox[0]);
  if (sequence.meta?.quality_profile === 'showcase' && sequence.meta?.legend === undefined
    && legendHeight > viewBox[1] && !measureLegend(legendEntries(), legendLayout())) {
    problems.push(`Sequence content ends at y=${contentBottom}, leaving no room for the legend below it — set meta.viewBox[1] to at least ${legendHeight} or omit meta.viewBox so the canvas grows.`);
  }

  if (problems.length) {
    throwDiagnosticProblems('Sequence layout validation failed', problems, {
      subject: { diagramType: 'sequence' },
      diagnostics,
    });
  }
}

function renderParticipant(participant) {
  const fill = componentFill[participant.type] || 'c-external';
  const hasSub = participant.sublabel != null && participant.sublabel !== '';
  const labelFontSize = fittedNodeFontSize(participant.label, brandLabelFitWidth(participant, layout.participantW), 11, 8);
  // Fitting a smaller title moves its top down; lift the whole text block equally.
  const fittedTextOffset = (11 - labelFontSize) / 2;
  const sublabelFontSize = hasSub ? fittedNodeFontSize(participant.sublabel, layout.participantW, readableSublabelPreferred, readableSublabelMinimum) : 0;
  const labelY = layout.topY + (hasSub ? layout.participantLabelY : layout.participantSingleLabelY) - fittedTextOffset;
  const sublabelY = layout.topY + layout.participantSublabelY - fittedTextOffset;
  const sub = hasSub
    ? `\n          <text data-detail="context" x="${participant.cx}" y="${sublabelY}" class="t-muted" font-size="${sublabelFontSize}" text-anchor="middle">${esc(participant.sublabel)}</text>`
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
  const changeBadge = renderChangeBadge(participant, nodeChangeBadgePos({
    x: participant.x,
    y: layout.topY,
    width: layout.participantW,
    height: layout.participantH,
  }, { rx: 6, rightInset: brand ? 26 : 0, avoid: [
    centredTextBox(participant.cx, labelY, labelFontSize, participant.label),
    hasSub && centredTextBox(participant.cx, sublabelY, sublabelFontSize, participant.sublabel),
  ] }));
  const badge = changeBadge ? `\n          ${changeBadge}` : '';
  return wrapSingleChildAnchor(`        <g ${focusNodeAttrs(participant.id, participant.label, passport, sequence.meta.locale)}${changeNodeAttrs(changeReview, participant)}>
          ${focusNodeTitle(participant.label, passport)}
          <rect x="${participant.x}" y="${layout.topY}" width="${layout.participantW}" height="${layout.participantH}" rx="6" class="c-mask"/>
          <rect x="${participant.x}" y="${layout.topY}" width="${layout.participantW}" height="${layout.participantH}" rx="6" class="${fill}"${animateAttr(sequence.meta, 'node', participant.index)} stroke-width="1.5"/>
          ${renderSemanticSigil(participant.type, { icon: participant.icon, x: participant.x + 6, y: layout.topY + 6 })}${brand ? `\n          ${brand}` : ''}
          <text data-node-label=""${hasSub ? ' data-detail-anchor=""' : ''} x="${participant.cx}" y="${labelY}" class="t-primary" font-size="${labelFontSize}" font-weight="600" text-anchor="middle">${esc(participant.label)}</text>${sub}${mark}${badge}
        </g>`, drilldowns);
}

// Lifelines never enter the legend band. The legend is placed below all
// timeline content, so stopping above its title still reaches every message.
function lifelineEnd() {
  const legend = measureLegend(legendEntries(), legendLayout());
  return legend?.titleY == null ? layout.lifelineBottom : Math.min(layout.lifelineBottom, legend.titleY - 22);
}

function renderLifeline(participant, end) {
  return `        <path d="M ${participant.cx} ${layout.lifelineTop} L ${participant.cx} ${end}" class="a-default" stroke-width="0.8" stroke-dasharray="3,7"/>`;
}

function renderSegment(segment, index) {
  return `        <rect data-graph-role="structural-frame" data-composition-frame-kind="segment" data-composition-frame-id="${index}"${changeFrameAttrs(changeReview, segmentFrame(segment))} x="48" y="${segment.from}" width="${viewBox[0] - 96}" height="${segment.to - segment.from}" rx="10" class="c-lane" stroke-width="1"/>`;
}

function renderSegmentLabel(segment, index) {
  const label = segmentLabelBox(segment);
  const frame = { x: 48, y: segment.from, width: viewBox[0] - 96, height: segment.to - segment.from };
  const badge = renderChangeBadge(segment, frameChangeBadgePos(label, {
    maxRight: frame.x + frame.width - 8,
    fallback: nodeChangeBadgePos(frame, { rx: 10 }),
  }));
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
  const x = participant.cx - 5;
  const height = activation.to - activation.from;
  return `        <rect x="${x}" y="${activation.from}" width="10" height="${height}" rx="3" class="c-mask"/>
        <rect x="${x}" y="${activation.from}" width="10" height="${height}" rx="3" class="${fill}" stroke-width="1"/>`;
}

function messageLabel(message, x1, x2) {
  const box = messageLabelBox(message);
  const center = box ? box.x + box.width / 2 : (x1 + x2) / 2;
  const y = message.y - 10;
  const labelW = box?.width || messageLabelWidth(message);
  // A colored line gets a label in the same color, as in the legend swatches.
  // Gray lines (default and return) keep the readable muted text color.
  const accent = ['emphasis', 'security', 'dashed'].includes(message.variant) ? edgeLabelAccent(message.variant) : 't-muted';
  return `        <g data-detail="context">
          <rect x="${center - labelW / 2}" y="${y - 10}" width="${labelW}" height="${messageLabelHeight}" rx="3" class="c-mask"/>
          <text x="${center}" y="${y}" class="${accent}" font-size="${messageFontSize}" text-anchor="middle">${renderChangeEdgePrefix(message)}${esc(message.label)}</text>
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
  const { start, end, points } = messageGeometry(message);
  const [cls, marker] = arrowClass[message.variant || 'default'] || arrowClass.default;
  const strokeWidth = message.variant === 'emphasis' ? 1.8 : 1.4;
  const dash = message.variant === 'return' ? ' stroke-dasharray="3,5"' : '';
  const noteBox = noteLayout(message);
  const noteContent = noteBox?.lines.length > 1
    ? noteBox.lines.map((line, lineIndex) => `<tspan x="${noteBox.textX}" dy="${lineIndex ? NOTE_LINE_HEIGHT : 0}">${esc(line)}</tspan>`).join('')
    : esc(message.note);
  // Notes carry message conditions and already reserve timeline space. Keep
  // them readable at the default depth; Map still hides context without reflow.
  const note = noteBox
    ? `\n        <text data-detail="context" x="${noteBox.textX}" y="${noteBox.baseline}" class="t-muted" font-size="${noteBox.fontSize}"${noteBox.anchor ? ` text-anchor="${noteBox.anchor}"` : ''}>${noteContent}</text>`
    : '';
  return `        <g ${focusEdgeAttrs(message.from, message.to, message.label, index, message.id)}${changeEdgeAttrs(changeReview, message)}>
          <path data-composition-edge-from="${esc(message.from)}" data-composition-edge-to="${esc(message.to)}"${message.id ? ` data-composition-edge-id="${esc(message.id)}"` : ''} data-composition-points="${routePointsValue(points)}" d="${polylinePath(points)}" class="${cls}"${animateAttr(sequence.meta, 'edge', index)} stroke-width="${strokeWidth}"${dash} marker-end="url(#${changeMarkerFor(message, marker, changeReview)})"/>
${messageLabel(message, start, end)}${noteBackdrop(message)}${note}
        </g>`;
}


function legendLayout() {
  return {
    x: 40,
    baselineY: layout.legendY,
    width: viewBox[0] - 80,
    // The same content-based budget as legendRequiredHeight(): a wrapped
    // legend may use any rows it needs as long as it stays below the content.
    minTitleY: Math.max(layout.lifelineTop, contentBottom + LEGEND_CONTENT_GAP),
    unfit: sequence.meta?.legend === undefined ? 'hide' : 'error',
    diagramType: 'sequence',
  };
}

function renderLegend() {
  return renderResolvedLegend({
    entries: legendEntries(),
    locale: sequence.meta.locale,
    layout: legendLayout(),
    renderSwatch: (entry) => renderChangeLegendSwatch(entry)
      || `<path d="M ${entry.x} ${entry.baseline - 3} L ${entry.x + 34} ${entry.baseline - 3}" class="${entry.className}" stroke-width="${entry.strokeWidth || 1.4}"${entry.dash ? ` stroke-dasharray="${entry.dash}"` : ''} marker-end="url(#${entry.marker})"/>`,
  });
}

function renderSvg() {
  const participantList = [...participants.values()];
  // Same default-canvas contract as lifecycle: 920x760 is below the 1.55 wide
  // ratio, so without intrinsic-height the desktop Reader can neither narrow
  // nor scroll it and every default sequence fails the browser gate.
  const readerFit = sequence.meta?.viewBox ? '' : ' data-reader-fit="width-first"';
  return `      <svg viewBox="0 0 ${viewBox[0]} ${viewBox[1]}" data-sequence-column-fit="${columnFit}"${readerFit} ${svgRootAttrs(sequence.meta)} data-motion-choreography="sequence">
${svgAccessibleText(sequence.meta, 'sequence')}
${renderDefinitions(changeMarkerDefinitions(changeReview))}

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
${renderLegend()}
      </svg>`;
}

validateSequence();
const svg = renderSvg();
if (process.argv.includes('--layout-json')) {
  console.log(JSON.stringify(layoutReportFromSvg(svg, 'sequence'), null, 2));
} else {
  writeDiagram({
    outPath,
    template,
    diagramType: 'sequence',
    meta: sequence.meta,
    svg,
    cards: sequence.cards,
    sourceEvidence,
    diagram: sequence,
    layoutReport: () => layoutReportFromSvg(svg, 'sequence'),
  });
}
