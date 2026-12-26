import { rendererEnv, rendererContext } from '../shared/renderer-context.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { esc, renderDefinitions, textUnits } from '../shared/utils.mjs';
import { loadDiagram, writeDiagram } from '../shared/cli.mjs';
import {
  animateAttr,
  focusNodeAttrs,
  focusNodeTitle,
  svgAccessibleText,
  svgRootAttrs,
} from '../shared/svg-semantics.mjs';
import { throwDiagnosticProblems } from '../shared/diagnostics.mjs';
import { findReadableLegendAxisWidth, legendFootprint, resolveLegend, renderLegend as renderResolvedLegend } from '../shared/legend.mjs';
import {
  changeFrameAttrs,
  changeLegendEntries,
  changeNodeAttrs,
  changeReviewFor,
  frameChangeBadgePos,
  frameTitleBox,
  nodeChangeBadgePos,
  renderChangeBadge,
  renderChangeLegendSwatch,
} from '../shared/change-marks.mjs';
import { conservativeHeaderTextWidth, minimumRenderedTextWidth, nodeTextFit } from '../shared/text-fit.mjs';
import { translateMessage as i18nText, validateTranslations } from '../shared/i18n.mjs';
import { asArray, segmentRectClearanceWithin } from '../shared/geometry.mjs';
import {
  DECLARED_WIDE_READER_RATIO,
  DESKTOP_READER_DIAGRAM_WIDTH,
  MIN_PROJECTED_NODE_TEXT_PX,
  maxWideReaderCanvasWidth,
  meetsDesktopReadabilityFloor,
} from '../shared/desktop-readability.mjs';

import { sameEntry } from '../shared/path-semantics.mjs';
import { addReferenceBundles, addVerifiedSceneRepair, applyRepairChanges, referenceCandidates,
  referenceProbe, referenceSceneSize } from '../shared/reference-repair.mjs';

let graphemeSegmenter;
const STEM_CLEARANCE = 4;
const MAX_STEM_LANE_SIZE = 64;
const SOURCE_BADGE_INSET = 28;
const CHANGE_BADGE_CLEARANCE = 22;
const MAX_HEADER_REPAIR_DAYS = 3660;
// The timestamp alphabet also fits this advance in proportional Inter at 600.
const DISAMBIGUATED_TIME_ADVANCE = 0.66;

// A card in an inner row can hide an outer card's connector. Slide
// the inner card only if it can clear every farther stem while preserving
// its own time anchor, the rounded corners, and the gap to neighbouring cards.
export function clearTimelineStems(members, { axisX0, axisX1, cardGap }) {
  const cornerInset = 8;
  for (const side of ['above', 'below']) {
    const rows = [];
    for (const card of members) {
      if (card.side !== side) continue;
      (rows[card.row] ??= []).push(card);
    }
    const outer = [];
    for (const row of rows.reverse()) {
      if (!row) continue;
      for (const [index, card] of row.entries()) {
        if (!outer.some(({ x }) => x > card.left && x < card.left + card.width)) continue;
        const previous = row[index - 1];
        const next = row[index + 1];
        let low = Math.max(axisX0 + 4, card.x + cornerInset - card.width,
          previous ? previous.left + previous.width + cardGap : -Infinity);
        let high = Math.min(axisX1 - 4 - card.width, card.x - cornerInset,
          next ? next.left - cardGap - card.width : Infinity);
        for (const { x } of outer) {
          if (x <= card.x) low = Math.max(low, x + STEM_CLEARANCE);
          if (x >= card.x) high = Math.min(high, x - STEM_CLEARANCE - card.width);
        }
        if (low <= high) card.left = Math.max(low, Math.min(high, card.left));
      }
      outer.push(...row);
    }
  }
}

function stemEndY(card) {
  return card.side === 'above' ? card.top + card.height : card.top;
}

// An event can be too close in time to slide a blocking card past its stem.
// Bypass the blocking rows in the same lane, keeping both the time anchor and
// card attachment fixed. Leave unobstructed stems in their original positions.
function routeTimelineStems(cards, { axisX0, axisX1 }) {
  const clearance = STEM_CLEARANCE;
  const segments = points => points.slice(1).map(([x1, y1], i) => {
    const [x0, y0] = points[i];
    return { x0: Math.min(x0, x1), x1: Math.max(x0, x1), y0: Math.min(y0, y1), y1: Math.max(y0, y1) };
  });
  const intersects = (a, b) => a.x0 <= b.x1 && b.x0 <= a.x1 && a.y0 <= b.y1 && b.y0 <= a.y1;
  const collinear = (a, b) => (a.y0 === a.y1 && b.y0 === b.y1 && a.y0 === b.y0 && Math.min(a.x1, b.x1) >= Math.max(a.x0, b.x0))
    || (a.x0 === a.x1 && b.x0 === b.x1 && a.x0 === b.x0 && Math.min(a.y1, b.y1) >= Math.max(a.y0, b.y0));
  const direct = card => [[card.x, card.lineY], [card.x, stemEndY(card)]];
  for (const card of cards) {
    const inner = cards.filter(other => other.side === card.side && other.row < card.row);
    const blocking = inner.filter(({ left, width }) => left <= card.x && card.x <= left + width);
    if (!blocking.length) continue;
    const boxes = inner.map(({ left, width, top, height }) => ({ x: left, y: top, width, height }));
    const direction = card.side === 'above' ? -1 : 1;
    const baseStart = direction > 0
      ? Math.min(...blocking.map(box => box.top)) - clearance
      : Math.max(...blocking.map(box => box.top + box.height)) + clearance;
    const sameSide = cards.filter(other => other !== card && other.side === card.side);
    // A dense group needs more turns and may have room for rails on only one side.
    const denseGroup = sameSide.filter(other => other.t === card.t).length >= 4;
    const startSteps = denseGroup ? [0, 1.5, 3, 4.5, 6, 7.5, 9] : [0, 3, 6, 9];
    const railSteps = denseGroup ? [0, 4, 8, 12, 16, 20] : [0, 4, 8, 12];
    const rails = [...new Set(railSteps.flatMap(step =>
      boxes.flatMap(box => [box.x - clearance - step, box.x + box.width + clearance + step])))];
    // An outer simultaneous card will route after this one. Its temporary
    // direct stem would cut through this card, so it cannot reserve that space.
    const others = sameSide.filter(other => !(other.t === card.t && other.row > card.row && !other.stem))
      .flatMap(other => segments(other.stem ?? direct(other)).map((line, index) => ({
        line, index, simultaneous: other.t === card.t,
      })));
    function findStem(endGap) {
      const baseEnd = stemEndY(card) - direction * endGap;
      if ((baseEnd - baseStart) * direction < 0) return;
      let best;
      for (const startStep of startSteps) {
        const start = baseStart - direction * startStep;
        if ((start - card.lineY) * direction < 0) continue;
        for (const endStep of [0, 3, 6]) {
          const end = baseEnd - direction * endStep;
          if ((end - start) * direction < 0) continue;
          for (const x of rails) {
            if (x === card.x || x < axisX0 + clearance || x > axisX1 - clearance) continue;
            const points = [[card.x, card.lineY], [card.x, start], [x, start], [x, end], [card.x, end], [card.x, stemEndY(card)]]
              .filter(([px, py], i, all) => i === 0 || px !== all[i - 1][0] || py !== all[i - 1][1]);
            if (points.slice(1).some((pt, i) =>
              boxes.some(box => segmentRectClearanceWithin({ start: points[i], end: pt }, box, clearance) < clearance))) continue;
            const path = segments(points);
            // Simultaneous events can share only the initial run from their
            // exact time anchor. Their separate branches must still stay clear.
            if (path.some((seg, index) => others.some(other =>
              !(other.simultaneous && index === 0 && other.index === 0) && collinear(other.line, seg)))) continue;
            // intersects includes endpoint touches. A first branch starts on
            // the shared trunk, so that T-junction is not a crossing.
            const crossings = path.reduce((sum, segment, index) =>
              sum + others.filter(other => !(other.simultaneous && index + other.index <= 1)
                && intersects(other.line, segment)).length, 0);
            const distance = Math.abs(x - card.x) + startStep + endStep;
            if (!best || crossings < best.crossings || (crossings === best.crossings && distance < best.distance)) {
              best = { points, crossings, distance };
            }
          }
        }
      }
      return best?.points;
    }
    // A taller neighbour may leave only the minimum clearance for the last turn.
    if (card.stemEndGap) card.stem = findStem(card.stemEndGap);
    card.stem ??= findStem(clearance);
  }
}

export function compileTimeline(tl, {
  template, sourceEvidence, qualityProfile = tl.meta?.quality_profile, discoverFixes = true,
} = {}) {
  const verifyReference = referenceProbe(tl, 'events', compileTimeline,
    { template, sourceEvidence, qualityProfile, discoverFixes });
  const locale = tl.meta.locale;
  const ADVANCE = nodeTextFit.widthFactor;
  const MINUTE = 60_000;
  const HOUR = 60 * MINUTE;
  const DAY = 24 * HOUR;
  const READER_MIN_TEXT = 7.5;

  const automaticShowcase = qualityProfile === 'showcase' && tl.layout?.width == null;

  const layout = {
    margin: 28,
    top: 52,
    axisH: 60,
    // The lane column fits its longest label (13px bold), so a lane name never
    // runs into the axis.
    laneLabelW: asArray(tl.lanes).length
      ? Math.ceil(Math.max(88, ...tl.lanes.map((lane) => textUnits(lane.label) * 13 * nodeTextFit.widthFactor * 1.06 + 24)))
      : 0,
    edgePad: 72,
    breakW: 60,
    laneGap: 10,
    lanePad: 14,
    minimumLaneHeight: 56,
    cardChromeHeight: 9 + 12 + 7,
    // Room between the lane's time line and the nearest card on either side,
    // which the stem crosses.
    stemGap: 16,
    rowGap: 8,
    cardMaxW: 200,
    cardGap: 10,
    cardPadX: 10,
    cardAccent: 12,
    titleFont: 12.5,
    titleLine: 18,
    timeFont: 10.5,
    legendFont: 11,
    minTickPx: 84,
  };

  // ---- Input checks --------------------------------------------------------------
  // Time is the one fact this diagram draws, so every timestamp must parse and
  // state its own offset (the schema requires Z or ±HH:MM); the display zone must
  // be a real IANA zone, and every event must sit in a declared lane.
  // Date.parse normalizes some impossible dates (February 30 becomes March 2).
  // Check the authored calendar date independently of its UTC offset first.
  function validCalendarDate(timestamp) {
    const [year, month, day] = timestamp.slice(0, 10).split('-').map(Number);
    const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    return month >= 1 && month <= 12 && day >= 1 && day <= days[month - 1];
  }
  const authoredEvents = asArray(tl.events);
  // A timeline is written either in calendar dates (YYYY-MM-DD) or in instants
  // with an explicit offset, never both: placing a day against an instant needs
  // a time zone the document does not state. Calendar dates are drawn as whole
  // UTC days, so no display zone, offset or DST break applies to them.
  const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
  const dateOnly = authoredEvents.length > 0 && DATE_ONLY.test(authoredEvents[0].at);
  const timezone = dateOnly ? 'UTC' : tl.meta.timezone || 'UTC';
  {
    const problems = [];
    const details = [];
    const fail = (code, message, subject, evidence, supportedFixes) => {
      problems.push(message);
      details.push({ code, severity: 'error', message, subject: { diagramType: 'timeline', ...subject }, evidence, supportedFixes });
    };
    if (dateOnly && tl.meta.timezone !== undefined) {
      fail('timeline/date-only-timezone', 'meta.timezone has no effect on a timeline of calendar dates.',
        { path: '/meta/timezone' }, { timezone: tl.meta.timezone },
        ['Remove meta.timezone; calendar dates are drawn as whole days.', 'Write every event as a date and time with an explicit offset to draw it in a time zone.']);
    } else {
      try {
        new Intl.DateTimeFormat('en-US', { timeZone: timezone });
      } catch {
        fail('timeline/invalid-timezone', `meta.timezone "${timezone}" is not a recognised IANA time zone.`,
          { path: '/meta/timezone' }, { timezone }, ['Use an IANA zone such as "UTC", "Europe/Berlin", or "Asia/Shanghai".']);
      }
    }
    const mixed = authoredEvents.findIndex((event) => DATE_ONLY.test(event.at) !== dateOnly);
    if (mixed !== -1) {
      const event = authoredEvents[mixed];
      fail('timeline/mixed-time-precision', dateOnly
        ? `Event "${event.id}" has a date and time, but event "${authoredEvents[0].id}" has only a date; a timeline uses one form for every event.`
        : `Event "${event.id}" has only a date, but event "${authoredEvents[0].id}" has a date and time; a timeline uses one form for every event.`,
      { path: `/events/${mixed}/at`, nodeId: event.id }, { at: event.at, first: authoredEvents[0].at },
      ['Write every event as a calendar date (YYYY-MM-DD).', 'Write every event as a date and time with an explicit offset, e.g. "2026-10-01T10:05:00+08:00".']);
    }
    const laneIds = new Set();
    const duplicateLaneIds = new Set();
    for (const [index, lane] of asArray(tl.lanes).entries()) {
      if (laneIds.has(lane.id)) {
        duplicateLaneIds.add(lane.id);
        fail('timeline/duplicate-lane-id', `Lane id "${lane.id}" is declared twice.`,
          { path: `/lanes/${index}/id` }, { id: lane.id }, ['Give every lane a unique id and update its event references.']);
      }
      laneIds.add(lane.id);
    }
    const lanes = [...laneIds];
    const findLaneCandidates = referenceCandidates(laneIds, referenceSceneSize(tl));
    const seen = new Set();
    for (const [index, event] of authoredEvents.entries()) {
      if (seen.has(event.id)) fail('timeline/duplicate-id', `Event id "${event.id}" is declared twice.`, { path: `/events/${index}/id` }, { id: event.id }, ['Give every event a unique id.']);
      seen.add(event.id);
      if (!validCalendarDate(event.at) || !Number.isFinite(Date.parse(event.at))) {
        const date = DATE_ONLY.test(event.at);
        fail('timeline/invalid-timestamp', `Event "${event.id}" timestamp "${event.at}" is not a valid ${date ? 'calendar date' : 'date and time'}.`,
          { path: `/events/${index}/at`, nodeId: event.id }, { at: event.at },
          [date ? 'Use a real calendar date, e.g. "2026-10-01".' : 'Use ISO 8601 with an explicit offset, e.g. "2026-10-01T10:05:00+08:00".']);
      }
      if (laneIds.size && !laneIds.has(event.lane)) {
        const candidates = findLaneCandidates(event.lane).filter(id => !duplicateLaneIds.has(id));
        const evidence = { lane: event.lane ?? null, lanes, candidates };
        const supportedFixes = ['Set lane to one of the declared lane ids.', 'Declare the missing lane.'];
        fail('timeline/unknown-lane', event.lane === undefined
          ? `Event "${event.id}" has no lane, but the timeline declares lanes.`
          : `Event "${event.id}" names lane "${event.lane}", which is not declared.`,
        { path: `/events/${index}/lane`, nodeId: event.id }, evidence, supportedFixes);
      }
    }
    if (problems.length) {
      if (discoverFixes) {
        const missingLanes = details.filter(({ code }) => code === 'timeline/unknown-lane');
        if (missingLanes.length) {
          const repeated = addReferenceBundles(tl, 'lanes', missingLanes, {
            role: 'lane', verifiedField: 'verifiedLaneId', verifyReference,
            reference: ({ evidence }) => ({ id: evidence.lane }),
          });
          for (const diagnostic of missingLanes) {
            if (repeated.has(diagnostic)) continue;
            const { subject: { path, nodeId }, evidence } = diagnostic;
            const index = Number(path.split('/')[2]);
            if (verifyReference(evidence.candidates, index, 'lane')) {
              const [id] = evidence.candidates;
              evidence.verifiedLaneId = id;
              addVerifiedSceneRepair(tl, [diagnostic], {
                kind: 'source-confirmed-reference',
                changes: [{ op: Object.hasOwn(authoredEvents[index], 'lane') ? 'replace' : 'add', path, value: id }],
                condition: `If event ${JSON.stringify(nodeId)} belongs to lane ${JSON.stringify(id)} in the source timeline, `,
              });
            }
          }
        }
      }
      throwDiagnosticProblems('Timeline validation failed', problems, { code: 'timeline/input', subject: { diagramType: 'timeline' }, diagnostics: details });
    }
  }

  // ---- Time zone formatting ------------------------------------------------------
  const partsFormat = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone, hourCycle: 'h23', era: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
  function wall(ms) {
    const parts = Object.fromEntries(partsFormat.formatToParts(new Date(ms)).map((part) => [part.type, part.value]));
    return { y: parts.era === 'BC' ? String(1 - Number(parts.year)) : parts.year, mo: parts.month, d: parts.day, h: parts.hour, mi: parts.minute, s: parts.second };
  }
  // Offset of the display zone at an instant, in ms (local wall clock - UTC).
  function zoneOffset(ms) {
    const w = wall(ms);
    const local = new Date(0);
    local.setUTCFullYear(+w.y, +w.mo - 1, +w.d);
    local.setUTCHours(+w.h, +w.mi, +w.s, 0);
    return local.getTime() - Math.floor(ms / 1000) * 1000;
  }
  function offsetLabel(ms, { exactSeconds = automaticShowcase } = {}) {
    if (!exactSeconds) {
      const minutes = Math.round(zoneOffset(ms) / MINUTE);
      const sign = minutes < 0 ? '-' : '+';
      const abs = Math.abs(minutes);
      return `UTC${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
    }
    const totalSeconds = Math.round(zoneOffset(ms) / 1000);
    const sign = totalSeconds < 0 ? '-' : '+';
    const minutes = Math.floor(Math.abs(totalSeconds) / 60);
    const seconds = Math.abs(totalSeconds) % 60;
    return `UTC${sign}${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
      + (seconds ? `:${String(seconds).padStart(2, '0')}` : '');
  }

  function isRepeatedWallTime(ms) {
    const actual = zoneOffset(ms);
    return [-26, -24, -18, -12, -6, -3, -2, -1, 1, 2, 3, 6, 12, 18, 24, 26].some(hours => {
      const other = zoneOffset(ms + hours * HOUR);
      // The second instant must map back to the same local wall clock.
      return other !== actual && zoneOffset(ms + actual - other) === other;
    });
  }

  function rangeHasDifferentOffset(start, end, offset, probes) {
    for (let i = 1; i <= probes; i += 1) {
      if (zoneOffset(Math.round(start + (end - start) * i / (probes + 1))) !== offset) return true;
    }
    return false;
  }

  // ---- Events in time order -------------------------------------------------------
  const events = authoredEvents
    .map((event, index) => ({ ...event, index, t: Date.parse(event.at) }))
    .sort((a, b) => a.t - b.t || a.index - b.index);
  const times = [...new Set(events.map((event) => event.t))];
  const first = times[0];
  const last = times.at(-1);
  const span = last - first;

  function spanHasMixedOffsets() {
    const firstOffset = zoneOffset(first);
    if (times.some(time => time !== first && zoneOffset(time) !== firstOffset)) return true;
    if (span === 0) return false;
    const year = 366 * DAY;
    if (span <= year) return rangeHasDifferentOffset(first, last, firstOffset, 36);
    if (span <= 250 * year) {
      for (let probe = first + 90 * DAY; probe < last; probe += 90 * DAY) {
        if (zoneOffset(probe) !== firstOffset) return true;
      }
    }
    // Sample a year near each endpoint so a multi-year stride cannot sample
    // only the same season. Keep the entire search independent of tick count.
    return rangeHasDifferentOffset(first, first + year, firstOffset, 12)
      || rangeHasDifferentOffset(last - year, last, firstOffset, 12)
      || rangeHasDifferentOffset(first, last, firstOffset, 12);
  }
  const showOffsets = automaticShowcase && timezone !== 'UTC'
    && (spanHasMixedOffsets() || times.some(isRepeatedWallTime));
  const showSeconds = times.some(time => time % MINUTE !== 0
    || (automaticShowcase && (time + zoneOffset(time)) % MINUTE !== 0));
  const firstWall = wall(first);
  const lastWall = wall(last);
  const spansYears = firstWall.y !== lastWall.y;
  const multiDay = spansYears || firstWall.mo !== lastWall.mo || firstWall.d !== lastWall.d;
  // A calendar date without its year is ambiguous across years, so date-only
  // labels state it whenever the events span more than one year.
  const showYear = (automaticShowcase || dateOnly) && spansYears;
  const dateLabel = ({ y, mo, d }) => showYear
    ? `${y.replace(/\d+/, digits => digits.padStart(4, '0'))}-${mo}-${d}`
    : `${mo}-${d}`;
  const fullDate = ({ y, mo, d }) => `${y.replace(/\d+/, digits => digits.padStart(4, '0'))}-${mo}-${d}`;
  function clockLabel(ms, { seconds = showSeconds, date = multiDay } = {}) {
    const w = wall(ms);
    if (dateOnly) return dateLabel(w);
    const fraction = new Date(ms).getUTCMilliseconds();
    return `${date ? `${dateLabel(w)} ` : ''}${w.h}:${w.mi}${seconds ? `:${w.s}${fraction ? `.${String(fraction).padStart(3, '0')}` : ''}` : ''}`;
  }

  function durationLabel(ms) {
    const units = [['d', DAY], ['h', HOUR], ['min', MINUTE], ['s', 1000]];
    const parts = [];
    let rest = ms;
    for (const [unit, size] of units) {
      const value = Math.floor(rest / size);
      if (value) parts.push(`${value} ${unit}`);
      rest -= value * size;
      if (parts.length === 2) break;
    }
    // Sub-second gaps are representable (timestamps keep milliseconds); state
    // them instead of reporting "0 s". Longer durations keep their existing
    // whole-unit labels.
    return parts.join(' ') || `${Math.round(ms)} ms`;
  }

  // The visible break label is approximate (it carries ≈), so it rounds to the
  // two most significant adjacent units: "15 h", never "15 h 3 s".
  function approximateDuration(ms) {
    const units = [['d', DAY], ['h', HOUR], ['min', MINUTE], ['s', 1000]];
    const index = units.findIndex(([, size]) => ms >= size);
    if (index === -1) return `${Math.round(ms)} ms`;
    const [major, majorSize] = units[index];
    if (index === units.length - 1) return `${Math.round(ms / majorSize)} ${major}`;
    const [minor, minorSize] = units[index + 1];
    let whole = Math.floor(ms / majorSize);
    let rest = Math.round((ms - whole * majorSize) / minorSize);
    if (rest * minorSize >= majorSize) { whole += 1; rest = 0; }
    return rest ? `${whole} ${major} ${rest} ${minor}` : `${whole} ${major}`;
  }

  // ---- Axis segments and disclosed breaks ----------------------------------------
  // A quiet period much longer than the timeline's ordinary rhythm would squeeze
  // every other event into a sliver. With `layout.breaks: "auto"` (the default)
  // such a gap is drawn as a fixed-width break that states the omitted duration,
  // so the axis stays proportional inside each segment and never hides that it
  // was compressed. A gap is a break when it is longer than eight times the
  // median gap and longer than a tenth of the whole span; at most eight are
  // drawn (the longest), so bursts of activity get readable room.
  const gaps = times.slice(1).map((time, index) => ({ from: times[index], to: time, length: time - times[index] }));
  const sortedGaps = gaps.map((gap) => gap.length).sort((a, b) => a - b);
  const medianGap = sortedGaps.length ? sortedGaps[Math.floor((sortedGaps.length - 1) / 2)] : 0;
  const SEGMENT_FLOOR = 28;
  const candidates = tl.layout?.breaks === 'none' ? [] : gaps
    .filter((gap) => gap.length > 8 * medianGap && gap.length > 0.1 * span)
    .sort((a, b) => b.length - a.length)
    .slice(0, 8)
    .map((gap) => {
      const label = `≈ ${approximateDuration(gap.length)}`;
      const width = Math.max(layout.breakW, Math.ceil(textUnits(label) * 10.5 * ADVANCE + 18));
      return { ...gap, label, width };
    });

  const axisX0 = layout.margin + layout.laneLabelW;
  function layoutAxis(axisWidth) {
    // Reserve room for proportional time before accepting a break. If fixed-width
    // labels would exhaust the authored axis, leave shorter quiet periods on the
    // linear scale instead of collapsing all distinct instants to one position.
    const breaks = [];
    let fixedWidth = layout.edgePad * 2 + SEGMENT_FLOOR;
    for (const gap of candidates) {
      const addedWidth = gap.width + SEGMENT_FLOOR;
      if (fixedWidth + addedWidth + layout.minTickPx > axisWidth) continue;
      breaks.push({ ...gap });
      fixedWidth += addedWidth;
    }
    breaks.sort((a, b) => a.from - b.from);

    const segments = [];
    {
      let start = first;
      for (const gap of breaks) {
        segments.push({ start, end: gap.from });
        start = gap.to;
      }
      segments.push({ start, end: last });
    }
    const linearTime = segments.reduce((sum, segment) => sum + (segment.end - segment.start), 0);
    // A break is as wide as its duration label; every segment gets a small floor
    // width so a lone event between two breaks never shares their x, and the rest
    // of the axis is shared in proportion to time. Inside a segment the scale is
    // one constant, so distances there are exact.
    const drawable = axisWidth - layout.edgePad * 2
      - breaks.reduce((sum, gap) => sum + gap.width, 0) - SEGMENT_FLOOR * segments.length;
    const scale = linearTime > 0 ? Math.max(0, drawable) / linearTime : 0;
    {
      let x = axisX0 + layout.edgePad;
      const share = linearTime > 0 ? 0 : Math.max(0, drawable) / segments.length;
      for (const [index, segment] of segments.entries()) {
        const inner = (segment.end - segment.start) * scale + share;
        segment.x0 = x + SEGMENT_FLOOR / 2 + (segment.end === segment.start ? inner / 2 : 0);
        segment.x1 = segment.end === segment.start ? segment.x0 : segment.x0 + inner;
        x += SEGMENT_FLOOR + inner;
        if (index < breaks.length) {
          breaks[index].x0 = x;
          breaks[index].x1 = x + breaks[index].width;
          x += breaks[index].width;
        }
      }
    }
    const axisX1 = axisX0 + axisWidth;

    function xOf(time) {
      const segment = segments.find((candidate) => time >= candidate.start && time <= candidate.end) ?? segments[0];
      return Math.round((segment.x0 + (time - segment.start) * scale) * 100) / 100;
    }
    return { breaks, segments, scale, axisX1, xOf };
  }

  // Ticks fall on the display zone's wall clock, so a +05:30 zone still ticks
  // on its own whole hours.
  const TICKS = [1000, 2000, 5000, 10_000, 15_000, 30_000, MINUTE, 2 * MINUTE, 5 * MINUTE, 10 * MINUTE, 15 * MINUTE, 30 * MINUTE,
    HOUR, 2 * HOUR, 3 * HOUR, 6 * HOUR, 12 * HOUR, DAY, 2 * DAY, 7 * DAY];

  function wallClockTicks(start, end, interval) {
    // 日探测只收集时区偏移，不把一天当成固定长度的当地日历日。
    // 即使时间段两端的偏移相同，也不能漏掉段内先进入、再退出的夏令时。
    const offsets = new Set([zoneOffset(start), zoneOffset(end)]);
    for (let probe = start + DAY; probe < end; probe += DAY) offsets.add(zoneOffset(probe));
    const candidates = new Set();
    for (const offset of offsets) {
      const firstTick = Math.ceil((start + offset) / interval) * interval - offset;
      for (let t = firstTick; t <= end; t += interval) {
        // 同一个墙钟时刻可能对应两个真实瞬间，也可能不存在。按实际偏移回查，
        // 保留回拨小时的两个刻度，并排除跳时或跳日期产生的虚构时刻。
        if (offsets.size === 1 || zoneOffset(t) === offset) candidates.add(t);
      }
    }
    return [...candidates].sort((left, right) => left - right);
  }

  // ---- Lanes and event cards ------------------------------------------------------
  const lanes = asArray(tl.lanes).length ? tl.lanes : [{ id: '__all', label: '' }];
  const laneOf = (event) => (asArray(tl.lanes).length ? event.lane : '__all');

  function wrapTitle(text, maxWidth) {
    const limit = Math.max(6, Math.floor(maxWidth / (layout.titleFont * ADVANCE * 1.05)));
    const words = String(text).split(/(\s+)/);
    const lines = [];
    let current = '';
    for (const word of words) {
      if (textUnits((current + word).trim()) <= limit) { current += word; continue; }
      if (current.trim()) lines.push(current.trim());
      current = word.trimStart();
      if (textUnits(current) > limit) {
        graphemeSegmenter ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' });
        let piece = '';
        let pieceUnits = 0;
        for (const { segment } of graphemeSegmenter.segment(current)) {
          const segUnits = textUnits(segment);
          if (piece && pieceUnits + segUnits > limit) {
            lines.push(piece);
            piece = segment;
            pieceUnits = segUnits;
          } else {
            piece += segment;
            pieceUnits += segUnits;
          }
        }
        current = piece;
      }
    }
    if (current.trim()) lines.push(current.trim());
    return lines;
  }

  const measuredCards = events.map((event) => {
    const time = `${clockLabel(event.t)}${showOffsets ? ` ${offsetLabel(event.t)}` : ''}`;
    const padLeft = layout.cardAccent + 2;
    const padding = padLeft + layout.cardPadX;
    const disambiguated = showYear || showOffsets;
    const timeWidth = textUnits(time) * layout.timeFont * (disambiguated ? DISAMBIGUATED_TIME_ADVANCE : ADVANCE);
    const titleWidth = textUnits(event.title) * layout.titleFont * ADVANCE * 1.05;
    const sourceBadgeInset = event.change && sourceEvidence?.nodes?.[event.id]?.length ? SOURCE_BADGE_INSET : 0;
    const badgeClearance = event.change ? sourceBadgeInset + CHANGE_BADGE_CLEARANCE : 0;
    // The title stays capped, but the timestamp and top-right badges must fit.
    const minimumTimeCardWidth = disambiguated ? timeWidth + padding + badgeClearance : 0;
    const naturalWidth = Math.min(layout.cardMaxW, Math.max(titleWidth, timeWidth) + padding);
    const width = Math.ceil(Math.max(naturalWidth, minimumTimeCardWidth));
    const lines = wrapTitle(event.title, width - padding);
    const height = layout.cardChromeHeight + lines.length * layout.titleLine;
    return { ...event, time, width, height, lines, padLeft, sourceBadgeInset };
  });

  // Within a lane, cards sit on either side of the lane's time line and pack
  // into rows outward from it: a card takes whichever side lets it sit closest
  // to the line without touching an earlier card, so simultaneous and close
  // events stack instead of overprinting, and a burst spreads both ways rather
  // than growing one tall column. Ties go below the line. The dot always stays
  // on the line, at the event's exact instant.
  const laneFrames = asArray(tl.lanes).map((lane) => ({
    id: lane.id,
    change: lane.change,
    emphasis: lane.emphasis,
    members: events.filter((event) => laneOf(event) === lane.id).map((event) => event.id),
  }));
  const laneFrameById = new Map(laneFrames.map((frame) => [frame.id, frame]));
  const changeReview = changeReviewFor({ nodes: events, frames: laneFrames });
  const laneRowGap = changeReview.active ? 12 : layout.rowGap;
  const laneStemGap = changeReview.active ? 18 : layout.stemGap;

  // ---- Legend ---------------------------------------------------------------------
  const KIND_TONE = { default: 'external', change: 'frontend', alert: 'security', action: 'messagebus', recovery: 'backend' };
  const kindOf = (event) => event.kind || 'default';
  const semanticLegendEntries = resolveLegend(tl.meta?.legend,
    Object.keys(KIND_TONE).map((kind) => ({ kind, label: i18nText(locale, `legend.timeline.${kind}`), interactive: false })),
    new Set(events.map(kindOf)))
    .filter((entry, _, all) => all.length > 1);
  const legendEntries = [
    ...semanticLegendEntries,
    ...changeLegendEntries(changeReview, tl.meta?.legend, locale),
  ];
  const legendBaseHeight = legendEntries.length ? 34 : 0;

  function placeTimeline(axisWidth) {
    const axis = layoutAxis(axisWidth);
    const membersByLane = new Map(lanes.map((lane) => [lane.id, []]));
    const cards = measuredCards.map((card) => {
      const x = axis.xOf(card.t);
      // Centre the card on its instant, clamped to the axis area.
      const left = Math.min(Math.max(x - card.width / 2, axisX0 + 4), axis.axisX1 - card.width - 4);
      const placed = { ...card, x, left };
      membersByLane.get(laneOf(card)).push(placed);
      return placed;
    });
    const laneLayout = [];
    let y = layout.top + layout.axisH;
    for (const lane of lanes) {
      const members = membersByLane.get(lane.id);
      const sides = { above: { ends: [], heights: [] }, below: { ends: [], heights: [] } };
      const fit = (side, card) => {
        const index = sides[side].ends.findIndex((end) => card.left >= end + layout.cardGap);
        return index === -1 ? sides[side].ends.length : index;
      };
      for (const card of members) {
        const above = fit('above', card);
        const below = fit('below', card);
        card.side = above < below ? 'above' : 'below';
        card.row = card.side === 'above' ? above : below;
        const side = sides[card.side];
        side.ends[card.row] = card.left + card.width;
        side.heights[card.row] = Math.max(side.heights[card.row] || 0, card.height);
      }
      if (automaticShowcase && !changeReview.active && members.length <= MAX_STEM_LANE_SIZE) {
        clearTimelineStems(members, { axisX0, axisX1: axis.axisX1, cardGap: layout.cardGap });
        // If a stem still needs to turn around a wrapped card, reserve a full
        // stem gap beyond that card and put the bend halfway across the gap.
        for (const outer of members) {
          if (!outer.row) continue;
          const inner = members.find(card => card.side === outer.side && card.row === outer.row - 1
            && card.lines.length > 1 && card.left <= outer.x && outer.x <= card.left + card.width);
          if (!inner) continue;
          const { heights } = sides[inner.side];
          heights[inner.row] = Math.max(heights[inner.row], inner.height + laneStemGap - laneRowGap);
          outer.stemEndGap = laneStemGap / 2;
        }
      }
      const extent = (side) => side.heights.reduce((sum, height) => sum + height + laneRowGap, 0) - (side.heights.length ? laneRowGap : 0);
      const aboveExtent = extent(sides.above);
      const lineY = y + layout.lanePad + (aboveExtent ? aboveExtent + laneStemGap : 10);
      const offsets = (side) => {
        const out = [];
        side.heights.reduce((offset, height, row) => { out[row] = offset; return offset + height + laneRowGap; }, laneStemGap);
        return out;
      };
      const aboveOffset = offsets(sides.above);
      const belowOffset = offsets(sides.below);
      for (const card of members) {
        card.lineY = lineY;
        // Above the line a row is bottom-aligned to its edge nearest the line,
        // below it top-aligned, so every stem in a row has the same length.
        card.top = card.side === 'above' ? lineY - aboveOffset[card.row] - card.height : lineY + belowOffset[card.row];
      }
      const bottom = sides.below.heights.length ? lineY + belowOffset.at(-1) + sides.below.heights.at(-1) : lineY + 10;
      const height = Math.max(layout.minimumLaneHeight, bottom - y + layout.lanePad);
      laneLayout.push({ ...lane, y, height, lineY });
      y += height + layout.laneGap;
    }

    const contentBottom = laneLayout.at(-1).y + laneLayout.at(-1).height;
    const width = Math.ceil(axis.axisX1 + layout.margin);
    const legendWidth = width - layout.margin * 2;
    const footprint = legendFootprint(legendEntries, { width: legendWidth, fontSize: layout.legendFont });
    const legendHeight = legendBaseHeight + footprint.extraHeight;
    const height = Math.ceil(contentBottom + layout.margin + legendHeight);
    const viewBox = [width, height];
    const legendFits = Number.isFinite(axis.scale) && viewBox.every(Number.isFinite) && footprint.minWidth <= legendWidth;
    return { ...axis, cards, laneLayout, contentBottom, viewBox, legendFits };
  }

  function minimumTimelineCanvasHeight(maxAxisWidth) {
    const widestAxis = layoutAxis(maxAxisWidth);
    // A narrower axis can select different breaks. Within each interval between
    // possible breaks, bound the scale using the most drawable space and least
    // time any layout can leave uncompressed.
    const possibleBreaks = widestAxis.breaks.length ? [...candidates].sort((a, b) => a.from - b.from) : [];
    const minimumLinearTime = span - possibleBreaks.reduce((sum, gap) => sum + gap.length, 0);
    const maxScale = minimumLinearTime > 0
      ? (maxAxisWidth - layout.edgePad * 2 - SEGMENT_FLOOR) / minimumLinearTime : 0;
    const minCardWidth = measuredCards.reduce((width, card) => Math.min(width, card.width), layout.cardMaxW);
    const rowSeparation = minCardWidth + layout.cardGap;
    const windows = new Map(lanes.map(({ id }) => [id, { cards: [], left: 0, height: 0, maxHeight: 0 }]));
    let segment = 0;
    for (const card of measuredCards) {
      while (segment < possibleBreaks.length && card.t >= possibleBreaks[segment].to) segment += 1;
      const x = possibleBreaks.length
        ? (card.t - (possibleBreaks[segment - 1]?.to ?? first)) * maxScale : widestAxis.xOf(card.t);
      const window = windows.get(laneOf(card));
      const height = card.height + laneRowGap;
      // Each card contains the interval of a minimum-width card clamped at the
      // same instant. Clamping those equal-width intervals only reduces their
      // separation. Allow 0.02px for rounding at the widest and narrower widths.
      while (window.left < window.cards.length) {
        const left = window.cards[window.left];
        if (left.segment === segment && x - left.x + 0.02 < rowSeparation) break;
        window.height -= left.height;
        window.left += 1;
      }
      window.cards.push({ x, segment, height });
      window.height += height;
      window.maxHeight = Math.max(window.maxHeight, window.height);
    }
    let height = layout.top + layout.axisH + layout.margin + legendBaseHeight
      + (lanes.length - 1) * layout.laneGap;
    for (const { maxHeight } of windows.values()) {
      // Each side of the line can save one row gap. An occupied lane
      // always has two pads, one stem gap, and at least 10px on the other side.
      const cardHeight = maxHeight - 2 * laneRowGap + 2 * layout.lanePad + laneStemGap + 10;
      height += maxHeight ? Math.max(layout.minimumLaneHeight, cardHeight) : layout.minimumLaneHeight;
    }
    return height;
  }

  function chooseTimelinePlacement() {
    const defaultWidth = 960;
    const initial = placeTimeline(tl.layout?.width ?? defaultWidth);
    // With one break and one proportional interval, repeated instants can
    // leave most of the canvas empty. Try one card width per distinct time
    // only for sparse lanes, where no stem needs to bypass another row.
    if (automaticShowcase && !changeReview.active && times.length === 3 && initial.breaks.length === 1
        && events.length >= 2 * times.length && events.length <= MAX_STEM_LANE_SIZE
        && initial.cards.every(card => card.row === 0)
        && initial.segments.some(segment => segment.x1 - segment.x0 > initial.viewBox[0] / 2)) {
      const compact = placeTimeline(times.length * layout.cardMaxW);
      const [width, height] = compact.viewBox;
      if (compact.breaks.length === initial.breaks.length && compact.legendFits && height === initial.viewBox[1]
          && measureHeader(false, compact.breaks.length).headerRight + layout.margin <= width
          && compact.cards.every((card, i) => card.side === initial.cards[i].side && card.row === initial.cards[i].row)
          && meetsDesktopReadabilityFloor(compact.viewBox, layout.titleFont, READER_MIN_TEXT)) return compact;
    }
    if (tl.layout?.width != null || meetsDesktopReadabilityFloor(initial.viewBox, layout.titleFont, READER_MIN_TEXT)) return initial;

    const canvasOverhead = layout.margin * 2 + layout.laneLabelW;
    const maxLegacyCanvas = DESKTOP_READER_DIAGRAM_WIDTH * layout.titleFont / MIN_PROJECTED_NODE_TEXT_PX;
    const legacyAxisWidth = Math.min(defaultWidth - 1, Math.floor(maxLegacyCanvas - canvasOverhead));
    const isWide = ([width, height]) => width / height >= DECLARED_WIDE_READER_RATIO;
    const initialIsWide = isWide(initial.viewBox);
    if (!initialIsWide && legacyAxisWidth < 420) return initial;

    const { minWidth: legendMinWidth } = legendFootprint(legendEntries, { width: Infinity, fontSize: layout.legendFont });
    const minAxisWidth = Math.max(420, legendMinWidth - layout.laneLabelW);

    if (initialIsWide) {
      // Above the legacy cap, layouts need both the wide aspect ratio and
      // enough text at the wide Reader's viewport cap.
      let low = Math.max(minAxisWidth, legacyAxisWidth + 1);
      let high = defaultWidth - 1;
      let widestReadable;
      while (low <= high) {
        const axisWidth = Math.floor((low + high) / 2);
        const candidate = placeTimeline(axisWidth);
        if (!isWide(candidate.viewBox)) {
          low = axisWidth + 1;
        } else if (meetsDesktopReadabilityFloor(candidate.viewBox, layout.titleFont, READER_MIN_TEXT)) {
          widestReadable = candidate;
          low = axisWidth + 1;
        } else {
          high = axisWidth - 1;
        }
      }
      if (widestReadable) return widestReadable;
    }

    if (legacyAxisWidth >= minAxisWidth) {
      const candidate = placeTimeline(legacyAxisWidth);
      if (meetsDesktopReadabilityFloor(candidate.viewBox, layout.titleFont, READER_MIN_TEXT)) return candidate;
    }
    return initial;
  }

  const { breaks, segments, scale, axisX1, xOf, cards, laneLayout, contentBottom, viewBox } = chooseTimelinePlacement();
  if (automaticShowcase && !changeReview.active) {
    const membersByLane = new Map(lanes.map(({ id }) => [id, []]));
    for (const card of cards) membersByLane.get(laneOf(card)).push(card);
    for (const members of membersByLane.values()) {
      if (members.length <= MAX_STEM_LANE_SIZE) routeTimelineStems(members, { axisX0, axisX1 });
    }
  }
  const [width, height] = viewBox;
  function validateHeaderOverflow(headerToCheck) {
    if (qualityProfile !== 'showcase' || Math.ceil(headerToCheck.minimumHeaderRight) <= width) return;
    const { minimumHeaderRight, headerRight } = headerToCheck;
    const headerRightPx = Math.ceil(headerRight);
    const requiredWidth = headerRightPx + layout.margin;
    const candidateAxisWidth = Math.max(480, Math.ceil(axisX1 - axisX0 + requiredWidth - width));
    const translationKeys = ['timeline.axis', `timeline.evidence.${tl.meta.evidence}`, ...(breaks.length ? ['timeline.compressed'] : [])];
    const translations = tl.meta.translations;
    const { unknownKeys, placeholderMismatches } = validateTranslations(translations);
    const rejectedKeys = new Set([...unknownKeys, ...placeholderMismatches.map(({ key }) => key)]);
    const key = translationKeys
      .filter(candidate => typeof translations?.[candidate] === 'string' && translations[candidate].length > 0 && !rejectedKeys.has(candidate))
      .sort((a, b) => translations[b].length - translations[a].length)[0];
    const path = key ? `/meta/translations/${key}` : tl.layout?.width !== undefined ? '/layout/width' : '/meta';
    const diag = {
      code: 'timeline/header-overflow', severity: 'error',
      message: `The timeline header reaches at least x=${Math.ceil(minimumHeaderRight)} beyond the ${width}px canvas.`,
      subject: { diagramType: 'timeline', path },
      evidence: { minimumRenderedRightPx: Math.ceil(minimumHeaderRight), headerRightPx, canvasWidthPx: width,
        requiredCanvasWidthPx: requiredWidth, candidateAxisWidthPx: candidateAxisWidth },
      supportedFixes: key ? [`Shorten ${path} while preserving its meaning.`]
        : ['Widen /layout/width so the full header fits within the canvas while keeping event text readable.'],
    };
    // A verified width suggestion renders a candidate, including its day-by-day
    // offset scan. Report the overflow directly when that scan would be large.
    const daysToScan = segments.reduce((sum, segment) => sum + (segment.end - segment.start) / DAY, 0);
    if (discoverFixes && daysToScan <= MAX_HEADER_REPAIR_DAYS && requiredWidth <= maxWideReaderCanvasWidth(layout.titleFont)) {
      const changes = [!tl.layout ? { op: 'add', path: '/layout', value: { width: candidateAxisWidth } }
        : { op: tl.layout.width === undefined ? 'add' : 'replace', path: '/layout/width', value: candidateAxisWidth }];
      const probe = referenceProbe(tl, 'events', compileTimeline, {
        template, sourceEvidence, qualityProfile, discoverFixes, hasVisibleLegend: legendEntries.length > 0,
      });
      if (probe(changes, applyRepairChanges)) {
        diag.supportedFixes = [`Set /layout/width to ${candidateAxisWidth} if the time axis can grow. This fits the full timeline header.`];
        addVerifiedSceneRepair(tl, [diag], { kind: 'optional-layout-width', changes, condition: 'If the time axis can grow, ' });
      }
    }
    throwDiagnosticProblems('Timeline validation failed', [diag.message], { subject: { diagramType: 'timeline' }, diagnostics: [diag] });
  }

  // Fixed-width timelines never depend on tick offsets for their header caption;
  // validate them before scanning ticks so huge spans fail immediately.
  let header;
  if (!automaticShowcase) {
    header = measureHeader(false);
    validateHeaderOverflow(header);
  }

  const ticks = [];
  for (const segment of segments) {
    const length = segment.end - segment.start;
    if (length <= 0 || scale <= 0) {
      ticks.push({ t: segment.start, x: segment.x0 });
      continue;
    }
    // Calendar dates tick on whole days only.
    const interval = TICKS.find((candidate) => (!dateOnly || candidate >= DAY) && candidate * scale >= layout.minTickPx) ?? TICKS.at(-1);
    const before = ticks.length;
    for (const t of wallClockTicks(segment.start, segment.end, interval)) ticks.push({ t, x: xOf(t), interval });
    // A segment too short for a regular tick still states where it starts.
    if (ticks.length === before) ticks.push({ t: segment.start, x: segment.x0, interval });
  }
  const tickSeconds = ticks.some((tick) => tick.interval < MINUTE);
  const tickMixedOffsets = automaticShowcase && timezone !== 'UTC' && (showOffsets || (() => {
    const firstOffset = zoneOffset(first);
    return ticks.some(tick => zoneOffset(tick.t) !== firstOffset);
  })());
  if (automaticShowcase) {
    header = measureHeader(tickMixedOffsets);
    validateHeaderOverflow(header);
  }

  function legendLayout() {
    return {
      x: layout.margin, baselineY: height - 16, width: width - layout.margin * 2,
      fontSize: layout.legendFont, minTitleY: contentBottom + 8, diagramType: 'timeline',
      widthRepair: ({ entry, widestEntry, minimumWidth }) => {
        const axisWidth = Math.max(480, Math.ceil(minimumWidth - layout.laneLabelW));
        const canvasOverhead = layout.margin * 2 + layout.laneLabelW;
        const maxAxisWidth = Math.max(480, Math.floor(maxWideReaderCanvasWidth(layout.titleFont) - canvasOverhead));
        const { readableWidth, probes } = qualityProfile === 'showcase'
          ? findReadableLegendAxisWidth({
            axisWidth, canvasOverhead, measureCanvas: placeTimeline,
            sourceTextPx: layout.titleFont, readerMinimumTextPx: READER_MIN_TEXT,
            minimumCanvasHeight: minimumTimelineCanvasHeight(maxAxisWidth),
          }) : { readableWidth: placeTimeline(axisWidth).legendFits ? axisWidth : null };
        const hasWidth = readableWidth !== null;
        const limitingEntry = hasWidth ? entry : widestEntry;
        const translationKey = limitingEntry.kind.startsWith('change-')
          ? `legend.change.${limitingEntry.kind.slice('change-'.length)}` : `legend.timeline.${limitingEntry.kind}`;
        const hasTranslation = tl.meta.translations?.[translationKey] === limitingEntry.label;
        const path = hasTranslation ? `/meta/translations/${translationKey}` : '/layout/width';
        const result = {
          entry: limitingEntry,
          subject: { path },
          evidence: {
            minimumLegendWidthPx: minimumWidth, candidateAxisWidthPx: readableWidth ?? axisWidth,
            ...(probes === undefined ? {} : { legendWidthProbes: probes }),
          },
          supportedFixes: hasWidth
            ? [`Set /layout/width to ${readableWidth} if the time axis can grow. This fits every legend entry.`]
            : hasTranslation ? [`Shorten ${path} while preserving its meaning. Widening the axis enough to fit the full legend would make event text too small.`] : [],
        };
        if (discoverFixes && hasWidth) {
          const changes = [!tl.layout ? { op: 'add', path: '/layout', value: { width: readableWidth } }
            : { op: tl.layout.width === undefined ? 'add' : 'replace', path: '/layout/width', value: readableWidth }];
          const probe = referenceProbe(tl, 'events', compileTimeline, {
            template, sourceEvidence, qualityProfile, discoverFixes, hasVisibleLegend: true,
          });
          if (probe(changes, applyRepairChanges)) {
            addVerifiedSceneRepair(tl, [result], { kind: 'optional-layout-width', changes, condition: 'If the time axis can grow, ' });
          }
        }
        return result;
      },
    };
  }

  // ---- Rendering ------------------------------------------------------------------
  function renderAxis() {
    const top = layout.top;
    const bottom = contentBottom;
    const lineY = top + layout.axisH - 10;
    // Tick labels never overprint each other or a break's duration label. On a
    // multi-day axis a tick names its date only when the date changes from the
    // previous label, so the axis reads "09-29 15:00 · 18:00 · 21:00".
    const taken = [];
    let lastDate = null;
    const shown = ticks.flatMap((tick) => {
      const date = dateLabel(wall(tick.t));
      const clock = clockLabel(tick.t, { seconds: tickSeconds, date: multiDay && date !== lastDate });
      const label = tickMixedOffsets ? `${clock} ${offsetLabel(tick.t).slice(3)}` : clock;
      const half = textUnits(label) * 10.5 * ADVANCE / 2 + 5;
      const box = [tick.x - half, tick.x + half];
      if (taken.some(([a, b]) => box[0] < b && a < box[1])) return [];
      taken.push(box);
      lastDate = date;
      return [{ ...tick, label }];
    });
    const grid = shown.map((tick) => `          <line x1="${tick.x}" y1="${lineY}" x2="${tick.x}" y2="${bottom}" class="tl-grid" stroke-width="1"/>
          <line x1="${tick.x}" y1="${lineY - 4}" x2="${tick.x}" y2="${lineY}" class="tl-axis" stroke-width="1"/>
          <text x="${tick.x}" y="${lineY - 10}" class="t-muted tl-tick" font-size="10.5" text-anchor="middle">${esc(tick.label)}</text>`).join('\n');
    const segmentLines = segments.map((segment, index) => {
      const from = index ? breaks[index - 1].x1 : axisX0 + 8;
      const to = index < breaks.length ? breaks[index].x0 : axisX1 - 8;
      return `          <line x1="${from}" y1="${lineY}" x2="${to}" y2="${lineY}" class="tl-axis" stroke-width="1"/>`;
    }).join('\n');
    const breakMarks = breaks.map((gap) => {
      const mid = (gap.x0 + gap.x1) / 2;
      const zig = (x) => `M ${x - 2.5} ${lineY - 6} L ${x + 2.5} ${lineY + 6}`;
      const omitted = i18nText(locale, 'timeline.break', { duration: durationLabel(gap.length) });
      return `          <g data-timeline-break="" data-break-ms="${gap.length}" aria-label="${esc(omitted)}" role="img">
            <rect x="${gap.x0 + 6}" y="${lineY}" width="${gap.width - 12}" height="${bottom - lineY}" fill="url(#tl-break-hatch)" class="tl-break-band"/>
            <path d="${zig(gap.x0 + 6)} ${zig(gap.x0 + 10)} ${zig(gap.x1 - 10)} ${zig(gap.x1 - 6)}" class="tl-break-zig" stroke-width="1.3" stroke-linecap="round" fill="none"/>
            <rect x="${mid - gap.width / 2 + 4}" y="${lineY - 41}" width="${gap.width - 8}" height="17" rx="8.5" class="tl-break-chip"/>
            <text x="${mid}" y="${lineY - 29}" class="t-muted" font-size="10" font-weight="700" text-anchor="middle">${esc(gap.label)}</text>
          </g>`;
    }).join('\n');
    return `${grid}\n${segmentLines}\n${breakMarks}`;
  }

  function measureHeader(mixedOffsets = showOffsets, breakCount = breaks.length) {
    const evidence = i18nText(locale, `timeline.evidence.${tl.meta.evidence}`);
    const evidenceW = Math.ceil(textUnits(evidence) * 10.5 * ADVANCE + 24);
    const date = multiDay ? '' : ` · ${firstWall.y}-${firstWall.mo}-${firstWall.d}`;
    // Calendar dates have no clock or zone to state; the caption gives their range.
    const zone = dateOnly
      ? `${fullDate(firstWall)}${multiDay ? ` – ${fullDate(lastWall)}` : ''}`
      : `${timezone}${timezone !== 'UTC' && !mixedOffsets ? ` (${offsetLabel(first)})` : ''}${date}`;
    const disclosure = breakCount ? ` · ${i18nText(locale, 'timeline.compressed', { count: breakCount })}` : '';
    const caption = `${i18nText(locale, 'timeline.axis')}: ${zone}${disclosure}`;
    const tone = tl.meta.evidence === 'observed' ? 'backend' : 'messagebus';
    const captionX = layout.margin + evidenceW + 14;
    const minimumHeaderRight = captionX + minimumRenderedTextWidth(caption, 11.5);
    const headerRight = Math.max(minimumHeaderRight, captionX + conservativeHeaderTextWidth(caption, 11.5));
    return { evidence, evidenceW, caption, tone, captionX, minimumHeaderRight, headerRight };
  }

  function renderHeader() {
    const { evidence, evidenceW, caption, tone, captionX } = header;
    return `        <g data-timeline-evidence="${esc(tl.meta.evidence)}">
          <rect x="${layout.margin}" y="14" width="${evidenceW}" height="22" rx="11" class="c-${tone}" stroke-width="1"/>
          <circle cx="${layout.margin + 11}" cy="25" r="3" class="t-${tone}"/>
          <text x="${layout.margin + evidenceW / 2 + 5}" y="29" class="t-${tone}" font-size="10.5" font-weight="700" text-anchor="middle">${esc(evidence)}</text>
        </g>
        <text data-timeline-axis-caption="" x="${captionX}" y="29.5" class="t-muted" font-size="11.5">${esc(caption)}</text>`;
  }

  function renderLanes() {
    return laneLayout.map((lane, index) => {
      const frame = laneFrameById.get(lane.id);
      const rect = { x: layout.margin - 8, y: lane.y, width: axisX1 - layout.margin + 8, height: lane.height };
      const frameAttrs = frame ? ` data-graph-role="structural-frame"${changeFrameAttrs(changeReview, frame)}` : '';
      const badgePos = lane.label
        ? frameChangeBadgePos(frameTitleBox(layout.margin, lane.lineY + 4.5, 13, lane.label), {
          maxRight: axisX0 - 2,
          fallback: nodeChangeBadgePos(rect, { rx: 10 }),
        })
        : nodeChangeBadgePos(rect, { rx: 10 });
      const badge = frame?.change ? `\n          ${renderChangeBadge(frame, badgePos)}` : '';
      return `        <g data-timeline-lane="${esc(lane.id)}">
          <rect x="${rect.x}" y="${rect.y}" width="${rect.width}" height="${rect.height}" rx="10" class="tl-lane${index % 2 ? ' tl-lane-alt' : ''}"${frameAttrs}/>
          <line x1="${axisX0 + 8}" y1="${lane.lineY}" x2="${axisX1 - 8}" y2="${lane.lineY}" class="tl-lane-line" stroke-width="1.5" stroke-linecap="round"/>
          ${lane.label ? `<text x="${layout.margin}" y="${lane.lineY + 4.5}"${frame?.change === 'removed' ? ' data-change="removed"' : ''} class="t-primary" font-size="13" font-weight="700">${esc(lane.label)}</text>` : ''}${badge}
        </g>`;
    }).join('\n');
  }

  function renderEvent(card, order) {
    const tone = KIND_TONE[kindOf(card)];
    const lane = laneLayout.find((entry) => entry.id === laneOf(card));
    // The Node index groups by the context before " › ", so the lane leads.
    const when = dateOnly ? fullDate(wall(card.t)) : `${clockLabel(card.t, { seconds: true, date: true })} ${offsetLabel(card.t)}`;
    const context = [lane?.label, when].filter(Boolean).join(' \u203a ');
    const passport = { kind: tone, sublabel: card.detail, context };
    const textX = card.left + card.padLeft;
    let y = card.top + 9 + 10;
    const time = `<text x="${textX}" y="${y}" class="t-${tone} tl-time" font-size="${layout.timeFont}" font-weight="600">${esc(card.time)}</text>`;
    y += 2;
    const title = card.lines.map((line) => {
      y += layout.titleLine;
      return `<tspan x="${textX}" y="${y}">${esc(line)}</tspan>`;
    }).join('');
    // A tone accent down the card's leading edge carries the event kind, so the
    // card body stays a quiet surface for the text.
    const accent = `<line x1="${card.left + 6}" y1="${card.top + 7}" x2="${card.left + 6}" y2="${card.top + card.height - 7}" class="tl-accent tl-accent-${tone}" stroke-width="3" stroke-linecap="round"/>`;
    const badge = card.change
      ? `\n          ${renderChangeBadge(card, nodeChangeBadgePos({ x: card.left, y: card.top, width: card.width, height: card.height }, { rx: 7, rightInset: card.sourceBadgeInset }))}`
      : '';
    return `        <g ${focusNodeAttrs(card.id, card.title, passport, locale)}${changeNodeAttrs(changeReview, card)} data-timeline-at="${esc(card.at)}" data-timeline-ms="${card.t}" data-timeline-x="${card.x}">
          ${focusNodeTitle(card.title, passport)}
          <rect x="${card.left}" y="${card.top}" width="${card.width}" height="${card.height}" rx="7" class="c-mask"/>
          <rect x="${card.left}" y="${card.top}" width="${card.width}" height="${card.height}" rx="7" class="c-${tone} tl-card"${animateAttr(tl.meta, 'node', order)} stroke-width="1"/>
          ${accent}
          ${time}
          <text data-node-label="" class="t-primary" font-size="${layout.titleFont}" font-weight="650">${title}</text>
          <circle cx="${card.x}" cy="${card.lineY}" r="4.75" class="t-${tone}"/>${badge}
        </g>`;
  }

  function legendSwatch(entry) {
    return renderChangeLegendSwatch(entry) ?? `<circle cx="${entry.x + 6}" cy="${entry.baseline - 4}" r="4.5" class="t-${KIND_TONE[entry.kind]} tl-dot" stroke-width="2"/>`;
  }

  function renderSvg() {
    const renderStem = card => {
      const attrs = `data-detail="context" data-timeline-stem="${esc(card.id)}"`;
      const style = `class="tl-stem tl-stem-${KIND_TONE[kindOf(card)]}" stroke-width="1"`;
      return card.stem
        ? `        <polyline ${attrs} points="${card.stem.map(point => point.join(',')).join(' ')}" ${style} fill="none"/>`
        : `        <line ${attrs} x1="${card.x}" y1="${card.lineY}" x2="${card.x}" y2="${stemEndY(card)}" ${style}/>`;
    };
    const legend = legendEntries.length ? renderResolvedLegend({ entries: legendEntries, locale, layout: legendLayout(), renderSwatch: legendSwatch }) : '';
    return `      <svg viewBox="0 0 ${viewBox[0]} ${viewBox[1]}" ${svgRootAttrs(tl.meta, qualityProfile, rendererEnv().ARCHIFY_QUALITY_PROFILE)} data-motion-choreography="sweep" data-timeline-ui="" data-reader-fit="intrinsic-height" data-reader-min-text="${READER_MIN_TEXT}">
${svgAccessibleText(tl.meta, 'timeline')}
${renderDefinitions(breaks.length ? `
          <pattern id="tl-break-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="6" class="tl-hatch" stroke-width="1"/></pattern>` : '')}
        <style>
          svg[data-timeline-ui] .tl-grid { stroke: var(--lane-stroke); stroke-dasharray: 2 4; opacity: .7; }
          svg[data-timeline-ui] .tl-axis { stroke: var(--text-dim); }
          svg[data-timeline-ui] .tl-lane { fill: var(--lane-fill); stroke: none; opacity: .75; }
          svg[data-timeline-ui] .tl-lane-alt { opacity: 0; }
          svg[data-timeline-ui] .tl-lane-line { stroke: var(--lane-stroke); }
          svg[data-timeline-ui] .tl-stem { stroke: var(--text-dim); }
          svg[data-timeline-ui] .tl-card { fill-opacity: .55; stroke-opacity: .5; }
          svg[data-timeline-ui] .tl-card.c-external { fill: var(--mask); stroke: var(--lane-stroke); stroke-opacity: 1; }
          svg[data-timeline-ui] .tl-dot { stroke: var(--mask); }
          svg[data-timeline-ui] .tl-halo { fill: var(--mask); }
          svg[data-timeline-ui] .tl-break-band { opacity: .55; }
          svg[data-timeline-ui] .tl-break-chip { fill: var(--mask); stroke: var(--lane-stroke); stroke-width: 1; }
          svg[data-timeline-ui] .tl-hatch { stroke: var(--lane-stroke); }
          svg[data-timeline-ui] .tl-break-zig { stroke: var(--text-dim); }
${Object.values(KIND_TONE).map((tone) => `          svg[data-timeline-ui] .tl-accent-${tone} { stroke: var(--${tone}-stroke); }
          svg[data-timeline-ui] .tl-stem-${tone} { stroke: color-mix(in srgb, var(--${tone}-stroke) 45%, var(--lane-stroke)); }
          svg[data-timeline-ui] .tl-pin-${tone} { fill: var(--${tone}-fill); stroke: color-mix(in srgb, var(--${tone}-stroke) 35%, transparent); stroke-width: 1; }`).join('\n')}
          svg[data-timeline-ui] .tl-tick, svg[data-timeline-ui] .tl-time { font-variant-numeric: tabular-nums; }${changeReview.active ? `
          svg[data-timeline-ui] [data-node-id][data-change="added"] > .tl-card { stroke: var(--backend-stroke); stroke-opacity: 1; stroke-width: 1.75; }
          svg[data-timeline-ui] [data-node-id][data-change="modified"] > .tl-card { stroke: var(--cloud-stroke); stroke-opacity: 1; stroke-width: 1.75; }
          svg[data-timeline-ui] [data-node-id][data-change="removed"] > .tl-card { stroke: var(--security-stroke); stroke-opacity: 1; stroke-width: 1.6; stroke-dasharray: 0.1,3.4; stroke-linecap: round; }
          svg[data-timeline-ui] [data-timeline-lane] > .tl-lane[data-change="added"] { opacity: 0.85; stroke: var(--backend-stroke); stroke-width: 1.25; }
          svg[data-timeline-ui] [data-timeline-lane] > .tl-lane[data-change="modified"] { opacity: 0.85; stroke: var(--cloud-stroke); stroke-width: 1.25; }
          svg[data-timeline-ui] [data-timeline-lane] > .tl-lane[data-change="removed"] { opacity: 0.62; stroke: var(--security-stroke); stroke-width: 1.4; stroke-dasharray: 0.1,3.4; stroke-linecap: round; }
          svg[data-timeline-ui] [data-timeline-lane] > .tl-lane[data-change-context="subdued"]:not(.tl-lane-alt) { opacity: 0.36; }` : ''}
          svg[data-timeline-ui] [data-node-id][data-emphasis] > .tl-card { stroke-opacity: 1; stroke-width: 2.4; }
        </style>

        <!-- Background Grid -->
        <rect width="100%" height="100%" fill="url(#grid)" />

${renderHeader()}

        <!-- Lanes -->
${renderLanes()}

        <!-- Time axis (proportional within each segment; breaks are disclosed) -->
${renderAxis()}

        <!-- Stems sit behind every card, so a stacked card is never crossed by
             another event's connector -->
${cards.map(renderStem).join('\n')}

        <!-- One halo layer under every dot, so events seconds apart merge into
             one outlined capsule instead of cutting crescents into each other -->
${cards.map((card) => `        <circle data-detail="context" cx="${card.x}" cy="${card.lineY}" r="7.5" class="tl-halo"/>`).join('\n')}
${cards.map((card) => `        <circle data-detail="context" cx="${card.x}" cy="${card.lineY}" r="6.5" class="tl-pin tl-pin-${KIND_TONE[kindOf(card)]}"/>`).join('\n')}

        <!-- Events in time order -->
${cards.map(renderEvent).join('\n')}

        <!-- Legend -->
${legend}
      </svg>`;
  }

  function buildLayoutReport() {
    return {
      ok: true,
      diagram_type: 'timeline',
      viewBox,
      timezone,
      scalePxPerMinute: Math.round(scale * MINUTE * 1000) / 1000,
      segments: segments.map(({ start, end, x0, x1 }) => ({ start, end, x0, x1 })),
      breaks: breaks.map(({ from, to, length, x0, x1 }) => ({ from, to, length, x0, x1 })),
      ticks: ticks.map(({ t, x }) => ({ t, x })),
      lanes: laneLayout.map(({ id, y, height, lineY }) => ({ id, y, height, lineY })),
      events: cards.map((card) => ({ id: card.id, t: card.t, lane: laneOf(card), x: card.x, left: card.left, top: card.top, width: card.width, height: card.height, row: card.row })),
    };
  }

  return { renderSvg, buildLayoutReport, hasVisibleLegend: legendEntries.length > 0 && tl.meta?.legend?.mode !== 'hidden' };
}

export async function renderFile() {
  const runtime = rendererContext() ?? process;
  const layoutJsonMode = runtime.argv.includes('--layout-json');
  const cliArgs = runtime.argv.filter((arg) => arg !== '--layout-json');
  const { diagram: tl, template, outPath, sourceEvidence, sourceWarnings } = loadDiagram({
    rendererDir: path.dirname(fileURLToPath(import.meta.url)),
    diagramType: 'timeline',
    defaultExample: 'payment-incident.timeline.json',
    argv: cliArgs,
  });
  const { renderSvg, buildLayoutReport } = compileTimeline(tl, {
    template, sourceEvidence, qualityProfile: rendererEnv().ARCHIFY_QUALITY_PROFILE || tl.meta?.quality_profile,
  });
  if (layoutJsonMode) {
    // No process.exit() here: let the write drain first, since exit would
    // discard the part of the report still buffered for a pipe.
    runtime.stdout.write(`${JSON.stringify(buildLayoutReport(), null, 2)}\n`);
  } else {
    writeDiagram({
      warnings: sourceWarnings,
      outPath,
      template,
      diagramType: 'timeline',
      meta: tl.meta,
      svg: renderSvg(),
      cards: tl.cards,
      sourceEvidence,
      diagram: tl,
      layoutReport: buildLayoutReport,
    });
  }
}

if (sameEntry(process.argv[1], fileURLToPath(import.meta.url)).status === 'match') {
  await renderFile();
}
