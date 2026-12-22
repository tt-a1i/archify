import { rendererEnv, rendererContext } from '../shared/renderer-context.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { esc, renderDefinitions, textUnits } from '../shared/utils.mjs';
import { loadDiagram, writeDiagram } from '../shared/cli.mjs';
import {
  animateAttr,
  focusEdgeAttrs,
  focusNodeAttrs,
  focusNodeTitle,
  svgAccessibleText,
  svgRootAttrs,
} from '../shared/svg-semantics.mjs';
import { throwDiagnosticProblems } from '../shared/diagnostics.mjs';
import { findReadableLegendAxisWidth, legendFootprint, resolveLegend, renderLegend as renderResolvedLegend } from '../shared/legend.mjs';
import {
  changeEdgeAttrs,
  changeLegendEntries,
  changeNodeAttrs,
  changeReviewFor,
  renderChangeBadge,
  renderChangeLegendSwatch,
} from '../shared/change-marks.mjs';
import { conservativeHeaderTextWidth, minimumRenderedTextWidth, nodeTextFit } from '../shared/text-fit.mjs';
import { translateMessage as i18nText, validateTranslations } from '../shared/i18n.mjs';
import { asArray } from '../shared/geometry.mjs';
import {
  DESKTOP_READER_DIAGRAM_WIDTH, MIN_PROJECTED_NODE_TEXT_PX, maxWideReaderCanvasWidth, meetsDesktopReadabilityFloor,
} from '../shared/desktop-readability.mjs';

let graphemeSegmenter;

import { sameEntry } from '../shared/path-semantics.mjs';
import { addReferenceBundles, addVerifiedSceneRepair, applyRepairChanges, parentCandidates,
  referenceProbe, referenceSceneSize } from '../shared/reference-repair.mjs';

export function compileWaterfall(wf, {
  template, sourceEvidence, qualityProfile = wf.meta?.quality_profile, discoverFixes = true,
} = {}) {
  const verifyReference = referenceProbe(wf, 'spans', compileWaterfall,
    { template, sourceEvidence, qualityProfile, discoverFixes });
  const locale = wf.meta.locale;
  const READER_MIN_TEXT = 7.5;
  const unit = wf.meta.unit || 'ms';
  // The schema spells microseconds `us` for ASCII input; the canvas uses µs.
  const unitLabel = unit === 'us' ? 'µs' : unit;
  const ADVANCE = nodeTextFit.widthFactor;

  const layout = {
    margin: 28,
    top: 52,
    axisH: 36,
    rowH: 25,
    barH: 14,
    indent: 18,
    nameFont: 12.5,
    durationFont: 11,
    legendFont: 11,
    columnGap: 28,
    minTickPx: 80,
  };

  // ---- Timing checks -------------------------------------------------------------
  // Bars are drawn from recorded timing only. A span states `end` or `duration`
  // (not both unless they agree); only `status: "incomplete"` may state neither,
  // and it is drawn as an open bar up to the last recorded instant instead of
  // with an invented end. Parents must exist and must not form a cycle.
  const problems = [];
  const details = [];
  function fail(code, message, subject, evidence, supportedFixes) {
    problems.push(message);
    details.push({ code, severity: 'error', message, subject: { diagramType: 'waterfall', ...subject }, evidence, supportedFixes });
  }
  const raw = asArray(wf.spans);
  const spanIndex = new Map(raw.map((span, index) => [span, index]));
  const byId = new Map();
  const duplicateIds = new Set();
  for (const [index, span] of raw.entries()) {
    if (byId.has(span.id)) {
      duplicateIds.add(span.id);
      fail('waterfall/duplicate-id', `Span id "${span.id}" is declared twice.`, { path: `/spans/${index}/id` }, { id: span.id }, ['Give every span a unique id.']);
    }
    byId.set(span.id, span);
    const hasEnd = Number.isFinite(span.end);
    const hasDuration = Number.isFinite(span.duration);
    const timing = (message, fixes, suffix = '') => fail('waterfall/invalid-timing', `Span "${span.id}" ${message}`, { path: `/spans/${index}${suffix}`, nodeId: span.id },
      { start: span.start, end: span.end ?? null, duration: span.duration ?? null, status: span.status ?? 'ok' }, fixes);
    if (hasDuration) {
      const derivedEnd = span.start + span.duration;
      if (!Number.isFinite(derivedEnd)) {
        timing('has a derived end outside the finite numeric range.', ['Rescale the recorded timing and unit to a representable range.']);
      } else if (span.duration > 0 && derivedEnd === span.start) {
        timing('has a positive duration that rounds to zero at its recorded start.',
          ['Express span start timestamps relative to a common trace origin so the positive duration remains representable.'], '/duration');
      }
    }
    if (hasEnd && span.end < span.start) timing(`ends (${span.end}) before it starts (${span.start}).`, ['Correct start or end from the recorded timing.']);
    if (hasEnd && hasDuration) {
      // end, start and duration are parsed independently as binary64, so three
      // roundings plus the subtraction can leave a residual even when the
      // decimal values agree exactly (1700000000.3 - 1700000000.1 - 0.2 is
      // 4.8e-8, not 0). Rounding noise is bounded by 2 epsilons of the largest
      // operand, so that is the agreement window; the 1e-9 floor keeps ordinary
      // strictness for small values (below a 2e-9 span the cap tightens the
      // window under that floor, which only ever rejects contradictions larger
      // than half the span). The window is also capped at half the
      // rendered span: at epoch scale the epsilon window can exceed the span
      // itself, and a disagreement it swallows would collapse the recorded
      // duration into a zero-length bar. A genuine disagreement above the
      // window is still diagnosed.
      const scale = Math.max(Math.abs(span.start), Math.abs(span.end), Math.abs(span.duration));
      const window = Math.min(Math.max(1e-9, 2 * Number.EPSILON * scale), Math.abs(span.end - span.start) / 2);
      if (Math.abs(span.end - span.start - span.duration) > window) {
        timing(`states end ${span.end} and duration ${span.duration}, which disagree with start ${span.start}.`, ['Keep only one of end or duration.']);
      }
    }
    if (!hasEnd && !hasDuration && span.status !== 'incomplete') {
      timing('has neither end nor duration. A span without a recorded end must be marked status "incomplete".', ['Add the recorded end or duration.', 'Set status to "incomplete" if the trace has no end for it.']);
    }
  }
  const findParentCandidates = parentCandidates(byId, duplicateIds, referenceSceneSize(wf));
  for (const [index, span] of raw.entries()) {
    if (span.parent !== undefined && !byId.has(span.parent)) {
      const candidates = findParentCandidates(span);
      const evidence = { parent: span.parent, candidates };
      const supportedFixes = ['Check the trace and name its declared parent span.'];
      fail('waterfall/missing-parent', `Span "${span.id}" names parent "${span.parent}", which is not declared.`,
        { path: `/spans/${index}/parent`, nodeId: span.id }, evidence, supportedFixes);
    }
  }
  {
    const reported = new Set();
    const settled = new Set();
    for (const span of raw) {
      const chain = [];
      const chainIndex = new Map();
      let current = span;
      while (current && current.parent !== undefined && !settled.has(current) && !chainIndex.has(current)
        && !duplicateIds.has(current.id) && !duplicateIds.has(current.parent)) {
        chainIndex.set(current, chain.length);
        chain.push(current);
        current = byId.get(current.parent);
      }
      for (const entry of chain) settled.add(entry);
      if (!chainIndex.has(current)) continue;
      const declarations = chain.slice(chainIndex.get(current));
      const key = declarations[0];
      if (reported.has(key)) continue;
      reported.add(key);
      const cycle = declarations.map(({ id }) => id);
      const parentPaths = declarations.map(entry => `/spans/${spanIndex.get(entry)}/parent`);
      fail('waterfall/cycle', `Parent links form a cycle: ${[...cycle, cycle[0]].map((id) => `"${id}"`).join(' -> ')}.`,
        { path: parentPaths[0], nodeId: cycle[0] }, { cycle, parentPaths }, ['Point one span in the cycle at a parent outside it.']);
    }
  }
  if (problems.length) {
    if (discoverFixes) {
      const missingParents = details.filter(({ code }) => code === 'waterfall/missing-parent');
      const repeated = addReferenceBundles(wf, 'spans', missingParents, {
        role: 'parent span', verifiedField: 'verifiedParentId', verifyReference,
        reference: ({ evidence }) => ({ id: evidence.parent }),
      });
      for (const diagnostic of missingParents) {
        if (repeated.has(diagnostic)) continue;
        const { subject: { path }, evidence } = diagnostic;
        const index = Number(path.split('/')[2]);
        if (verifyReference(evidence.candidates, index, 'parent')) {
          const [id] = evidence.candidates;
          evidence.verifiedParentId = id;
          addVerifiedSceneRepair(wf, [diagnostic], {
            kind: 'source-confirmed-reference',
            changes: [{ op: Object.hasOwn(raw[index], 'parent') ? 'replace' : 'add', path, value: id }],
            condition: `If span ${JSON.stringify(id)} is the recorded parent in the trace, `,
          });
        }
      }
    }
    throwDiagnosticProblems('Waterfall validation failed', problems, { code: 'waterfall/input', subject: { diagramType: 'waterfall' }, diagnostics: details });
  }

  // ---- Timing model --------------------------------------------------------------
  const recordedEnd = (span) => (Number.isFinite(span.end) ? span.end : Number.isFinite(span.duration) ? span.start + span.duration : null);
  const t0 = Math.min(...raw.map((span) => span.start));
  const t1 = Math.max(...raw.map((span) => recordedEnd(span) ?? span.start));
  const wall = t1 - t0;

  const spans = raw.map((span, index) => {
    const end = recordedEnd(span);
    const open = end === null;
    // An incomplete span with no end is drawn to the last recorded instant of
    // the trace and labelled as a lower bound, never as a measured duration.
    return { ...span, index, status: span.status || 'ok', open, end: open ? t1 : end, duration: (open ? t1 : end) - span.start };
  });
  const children = new Map(spans.map((span) => [span.id, []]));
  for (const span of spans) if (span.parent !== undefined) children.get(span.parent).push(span);
  const byStart = (a, b) => a.start - b.start || a.index - b.index;
  const rows = [];
  (function visit(list, depth) {
    for (const span of [...list].sort(byStart)) {
      rows.push({ ...span, depth });
      visit(children.get(span.id), depth + 1);
    }
  }(spans.filter((span) => span.parent === undefined), 0));

  function number(value) {
    if (value !== 0 && Math.abs(value) < 0.01) {
      return Math.abs(value) < 1e-6 ? Number(value.toPrecision(3)).toString()
        : value.toLocaleString('en-US', { maximumSignificantDigits: 3 });
    }
    const rounded = Math.abs(value) > Number.MAX_VALUE / 100 ? value : Math.round(value * 100) / 100;
    return rounded.toLocaleString('en-US', { maximumFractionDigits: 2 });
  }
  const formatDuration = (value) => `${number(value)} ${unitLabel}`;
  function percent(value) {
    if (!wall) return '100%';
    const share = (value / wall) * 100;
    return `${share >= 10 ? Math.round(share) : Math.round(share * 10) / 10}%`;
  }

  // ---- Tones ---------------------------------------------------------------------
  // Colour states who did the work: each service gets its own palette family in
  // order of first appearance, and a span without one inherits its parent's.
  // A span no service owns stays neutral. Red is never a service colour: it is
  // reserved for status "error", so a failure is never mistaken for a team.
  const SERVICE_TONES = ['frontend', 'backend', 'database', 'cloud', 'messagebus'];
  const services = [...new Set(rows.map((row) => row.service).filter(Boolean))];
  const serviceOf = new Map();
  for (const row of rows) serviceOf.set(row.id, row.service ?? (row.parent !== undefined ? serviceOf.get(row.parent) : undefined));
  const serviceTone = (service) => (service === undefined ? 'external' : SERVICE_TONES[services.indexOf(service) % SERVICE_TONES.length]);
  const STATUS_TONE = { error: 'security', cancelled: 'external' };
  const toneOf = (row) => STATUS_TONE[row.status] ?? serviceTone(serviceOf.get(row.id));

  // ---- Geometry ------------------------------------------------------------------
  // Name column: optional change gutter, tree indent, then a service dot, then the name.
  const byRowId = new Map(rows.map((row) => [row.id, row]));
  const guideEdges = rows
    .filter((row) => row.parent !== undefined)
    .map((row) => {
      const parent = byRowId.get(row.parent);
      const change = row.change === 'removed' || parent?.change === 'removed'
        ? 'removed'
        : row.change === 'added'
          ? 'added'
          : undefined;
      return { from: row.parent, to: row.id, ...(change ? { change } : {}) };
    });
  const guideEdgeByChild = new Map(guideEdges.map((edge) => [edge.to, edge]));
  const changeReview = changeReviewFor({ nodes: rows, edges: guideEdges });
  const diffGutter = changeReview.active ? 20 : 0;
  const NAME_DOT = 14;
  const nameWidth = (row) => diffGutter + row.depth * layout.indent + NAME_DOT + textUnits(row.name) * layout.nameFont * ADVANCE * 1.04;
  const labelW = Math.ceil(Math.max(140, ...rows.map(nameWidth)));
  const LABEL_GAP = 7;
  for (const row of rows) {
    const duration = formatDuration(row.duration);
    row.label = row.open ? i18nText(locale, 'waterfall.incomplete', { duration }) : duration;
    row.labelWidth = textUnits(row.label) * layout.durationFont * ADVANCE + 4;
  }
  const axisX0 = layout.margin + labelW + layout.columnGap;
  const scaleFor = (axisWidth) => wall > 0 ? axisWidth / wall : 0;
  const timeX = (t, scale) => Math.round((axisX0 + (t - t0) * scale) * 100) / 100;

  // ---- Legend -----------------------------------------------------------
  // The legend names the services (when more than one does work) and any status
  // that changes a bar's paint; a single-service trace with only ok spans needs
  // no key.
  const presentStatuses = new Set(rows.map((row) => row.status));
  // Past five services the palette repeats. Services that share a colour share
  // one entry, so the key never claims a colour belongs to a single service.
  const serviceLegendEntries = [...services.reduce((byTone, service) => {
    const tone = serviceTone(service);
    byTone.set(tone, [...(byTone.get(tone) || []), service]);
    return byTone;
  }, new Map())].map(([tone, owners]) => ({ kind: `service:${owners[0]}`, label: owners.join(' · '), owners, tone, interactive: false }));
  const legendEntries = [
    ...(wf.meta?.legend?.mode !== 'hidden' && services.length > 1 ? serviceLegendEntries : []),
    ...resolveLegend(wf.meta?.legend, ['error', 'cancelled', 'incomplete'].map((kind) => ({ kind, label: i18nText(locale, `legend.waterfall.${kind}`), tone: STATUS_TONE[kind] ?? 'external', interactive: false })), presentStatuses),
    ...changeLegendEntries(changeReview, wf.meta?.legend, locale),
  ];

  const rowsTop = layout.top + layout.axisH;
  const contentBottom = rowsTop + rows.length * layout.rowH + 8;
  const minimumCanvasOverhead = axisX0 + 24 + layout.margin;

  function canvasWidthAt(axisWidth) {
    const scale = scaleFor(axisWidth);
    // Widths past the finite scale limit bound the search from above.
    if (!Number.isFinite(scale)) return Infinity;
    const labelRight = Math.max(...rows.map(row => timeX(row.end, scale) + LABEL_GAP + row.labelWidth));
    const axisEnd = axisX0 + axisWidth;
    const labelRoom = Math.ceil(labelRight - axisEnd);
    return Math.ceil(axisEnd + Math.max(24, labelRoom) + layout.margin);
  }

  function measureCanvas(axisWidth, entries = legendEntries) {
    const width = canvasWidthAt(axisWidth);
    const legendWidth = width - layout.margin * 2;
    const footprint = legendFootprint(entries, { width: legendWidth, fontSize: layout.legendFont });
    const legendHeight = entries.length ? 34 + footprint.extraHeight : 0;
    const height = Math.ceil(contentBottom + layout.margin + legendHeight);
    const viewBox = [width, height];
    const canvasFinite = viewBox.every(Number.isFinite);
    return { axisWidth, viewBox, canvasFinite, legendFits: footprint.minWidth <= legendWidth };
  }

  function chooseWaterfallPlacement(entries = legendEntries) {
    const defaultWidth = 760;
    const initial = measureCanvas(wf.layout?.width ?? defaultWidth, entries);
    if (wf.layout?.width != null) return initial;
    if (initial.canvasFinite && (!initial.legendFits
      || meetsDesktopReadabilityFloor(initial.viewBox, layout.nameFont, READER_MIN_TEXT))) return initial;

    // As the axis grows, the canvas gets wider and the legend can only get
    // shorter. Try the widest axis under each Reader's text limit.
    const maxLegacyCanvasW = Math.floor(DESKTOP_READER_DIAGRAM_WIDTH * layout.nameFont / MIN_PROJECTED_NODE_TEXT_PX);
    for (const limit of [maxWideReaderCanvasWidth(layout.nameFont), maxLegacyCanvasW]) {
      let low = 420;
      let high = Math.min(defaultWidth - 1, limit - minimumCanvasOverhead);
      let axisWidth;
      while (low <= high) {
        const mid = Math.floor((low + high) / 2);
        if (canvasWidthAt(mid) <= limit) {
          axisWidth = mid;
          low = mid + 1;
        } else {
          high = mid - 1;
        }
      }
      if (axisWidth === undefined) continue;
      const candidate = measureCanvas(axisWidth, entries);
      if (candidate.canvasFinite && candidate.legendFits
        && meetsDesktopReadabilityFloor(candidate.viewBox, layout.nameFont, READER_MIN_TEXT)) return candidate;
    }
    return initial;
  }

  const { axisWidth, viewBox } = chooseWaterfallPlacement();
  const [width, height] = viewBox;
  const axisX1 = axisX0 + axisWidth;
  const scale = scaleFor(axisWidth);
  if (!Number.isFinite(scale)) {
    fail('waterfall/invalid-timing', 'The recorded range cannot form a finite axis scale.',
      { path: '/spans' }, { start: t0, end: t1, wall }, ['Rescale the recorded timing and unit to a representable range.']);
    throwDiagnosticProblems('Waterfall validation failed', problems, { diagnostics: details });
  }
  const xOf = (t) => timeX(t, scale);

  const NICE = [1, 2, 2.5, 5];
  const tickStep = (() => {
    if (!wall) return 1;
    const target = (layout.minTickPx / axisWidth) * wall;
    let magnitude = 10 ** Math.floor(Math.log10(target));
    for (;;) {
      for (const factor of NICE) if (factor * magnitude >= target) return factor * magnitude;
      magnitude *= 10;
    }
  })();
  const ticks = [];
  const firstTick = Math.ceil(t0 / tickStep) * tickStep;
  const tickCount = Math.max(0, Math.floor((t1 - firstTick) / tickStep + 1e-9) + 1);
  for (let index = 0; index < tickCount; index += 1) {
    const t = firstTick + index * tickStep;
    // Large timestamps can round adjacent ticks to the same double. Index-based
    // iteration remains bounded even when adding tickStep cannot advance t.
    if (ticks.at(-1)?.t !== t) ticks.push({ t, x: xOf(t) });
  }

  // Absolute times need enough precision for the axis and the shortest recorded
  // span, rather than the duration formatter's fixed significant-digit floor.
  const timeResolution = Math.min(tickStep, ...spans.filter(row => row.duration > 0).map(row => row.duration));
  function timeNumber(value) {
    const ordinary = number(value);
    if (Math.abs(value) < 1e21 && Math.abs(Number(ordinary.replaceAll(',', '')) - value) <= timeResolution / 100) return ordinary;
    const digits = value === 0 ? 1 : Math.min(17, Math.max(1, Math.floor(Math.log10(Math.abs(value))) - Math.floor(Math.log10(timeResolution)) + 2));
    const rounded = Number(value.toPrecision(digits));
    return Number.isFinite(rounded) ? rounded.toString() : value.toString();
  }

  const header = measureHeader();
  if (qualityProfile === 'showcase' && Math.ceil(header.minimumHeaderRight) > width) {
    const { minimumHeaderRight, headerRight } = header;
    const headerRightPx = Math.ceil(headerRight);
    const requiredWidth = headerRightPx + layout.margin;
    let low = Math.max(360, Math.ceil(axisWidth + requiredWidth - width));
    let high = Math.max(low, Math.ceil(requiredWidth - minimumCanvasOverhead));
    // At the upper bound even the minimum post-axis gutter contains the header.
    while (low < high) {
      const mid = low + Math.floor((high - low) / 2);
      if (canvasWidthAt(mid) < requiredWidth) low = mid + 1;
      else high = mid;
    }
    const candidateAxisWidth = low;
    const canWidenReadably = Number.isSafeInteger(candidateAxisWidth)
      && canvasWidthAt(candidateAxisWidth) <= maxWideReaderCanvasWidth(layout.nameFont);
    const translationKeys = ['waterfall.wall', `waterfall.evidence.${wf.meta.evidence}`];
    const translations = wf.meta.translations;
    const { unknownKeys, placeholderMismatches } = validateTranslations(translations);
    const rejectedKeys = new Set([...unknownKeys, ...placeholderMismatches.map(({ key }) => key)]);
    const key = translationKeys
      .filter(candidate => typeof translations?.[candidate] === 'string' && translations[candidate].length > 0 && !rejectedKeys.has(candidate))
      .sort((a, b) => translations[b].length - translations[a].length)[0];
    const path = key ? `/meta/translations/${key}` : wf.layout?.width !== undefined ? '/layout/width' : '/meta';
    const diag = {
      code: 'waterfall/header-overflow', severity: 'error',
      message: `The waterfall header reaches at least x=${Math.ceil(minimumHeaderRight)} beyond the ${width}px canvas.`,
      subject: { diagramType: 'waterfall', path },
      evidence: { minimumRenderedRightPx: Math.ceil(minimumHeaderRight), headerRightPx, canvasWidthPx: width,
        requiredCanvasWidthPx: requiredWidth, candidateAxisWidthPx: candidateAxisWidth },
      supportedFixes: key ? [`Shorten ${path} while preserving its meaning.`]
        : canWidenReadably ? ['Widen /layout/width so the full header fits within the canvas while keeping span text readable.'] : [],
    };
    if (discoverFixes && canWidenReadably) {
      const changes = [!wf.layout ? { op: 'add', path: '/layout', value: { width: candidateAxisWidth } }
        : { op: wf.layout.width === undefined ? 'add' : 'replace', path: '/layout/width', value: candidateAxisWidth }];
      const probe = referenceProbe(wf, 'spans', compileWaterfall, {
        template, sourceEvidence, qualityProfile, discoverFixes, hasVisibleLegend: legendEntries.length > 0,
      });
      if (probe(changes, applyRepairChanges)) {
        diag.supportedFixes = [`Set /layout/width to ${candidateAxisWidth} if the time axis can grow. This fits the full waterfall header.`];
        addVerifiedSceneRepair(wf, [diag], { kind: 'optional-layout-width', changes, condition: 'If the time axis can grow, ' });
      }
    }
    throwDiagnosticProblems('Waterfall validation failed', [diag.message], { subject: { diagramType: 'waterfall' }, diagnostics: [diag] });
  }

  const parentIds = new Set(rows.map((row) => row.parent).filter((id) => id !== undefined));
  const placed = rows.map((row, index) => {
    const y = rowsTop + index * layout.rowH;
    const x0 = xOf(row.start);
    const x1 = xOf(row.end);
    const width = Math.max(2, x1 - x0);
    // Every duration reads at the same place, just after its bar; the canvas
    // reserves room past the axis for the widest one, so a short operation and
    // a bar that ends at the wall-clock edge are labelled the same way.
    return { ...row, y, x0, x1, width, placement: 'after', tone: toneOf(row), parentBar: parentIds.has(row.id) };
  });

  const axisLabels = ticks.map(tick => {
    const text = `${timeNumber(tick.t)} ${unitLabel}`;
    const halfWidth = (textUnits(text) * 10.5 * ADVANCE + 4) / 2;
    const x = Math.max(layout.margin + halfWidth, Math.min(tick.x, width - layout.margin - halfWidth));
    return { text, x, left: x - halfWidth, right: x + halfWidth };
  });
  // Keep the endpoints readable; omit intermediate labels that cannot fit. The
  // ticks and the proportional time geometry remain unchanged.
  if (axisLabels.length > 1) {
    const first = axisLabels[0];
    const last = axisLabels.at(-1);
    const overlap = Math.max(0, first.right + 8 - last.left);
    const leftShift = Math.min(overlap, first.left - layout.margin);
    first.x -= leftShift;
    first.left -= leftShift;
    first.right -= leftShift;
    const rightShift = Math.min(overlap - leftShift, width - layout.margin - last.right);
    last.x += rightShift;
    last.left += rightShift;
    last.right += rightShift;
  }
  let previousLabelRight = -Infinity;
  for (const [index, label] of axisLabels.entries()) {
    const last = axisLabels.at(-1);
    if (label.left < previousLabelRight + 8 || (index > 0 && index < axisLabels.length - 1 && label.right + 8 > last.left)) continue;
    label.visible = true;
    previousLabelRight = label.right;
  }
  function renderedWaterfallSvgWidth(text, fontSize, letterSpacingEm = 0) {
    const collapsed = String(text ?? '').replace(/[ \t\r\n]+/g, ' ').trim();
    if (/^[\x20-\x7e]*$/u.test(collapsed)) return collapsed.length * (0.6 + letterSpacingEm) * fontSize;
    graphemeSegmenter ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' });
    let em = 0;
    for (const { segment } of graphemeSegmenter.segment(collapsed)) {
      if ((segment.includes('\u200d') && /\p{Extended_Pictographic}/u.test(segment))
        || /^\p{Extended_Pictographic}\p{Emoji_Modifier}/u.test(segment)
        || /^\p{Regional_Indicator}{2}$/u.test(segment)) {
        em += 1 + letterSpacingEm;
        continue;
      }
      for (const ch of segment) {
        if (/[\u200B-\u200F\u2060\uFE00-\uFE0F\uFEFF]|\p{Mark}/u.test(ch)) continue;
        em += (textUnits(ch) === 2 ? 1 : 0.6) + letterSpacingEm;
      }
    }
    return em * fontSize;
  }

  function conservativeWaterfallCaptionWidth(text, fontSize, letterSpacingEm = 0) {
    const collapsed = String(text ?? '').replace(/[ \t\r\n]+/g, ' ').trim();
    if (/^[\x20-\x7e]*$/u.test(collapsed)) return collapsed.length * (0.6 + letterSpacingEm) * fontSize;
    graphemeSegmenter ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' });
    let em = 0;
    for (const { segment } of graphemeSegmenter.segment(collapsed)) {
      if ((segment.includes('\u200d') && /\p{Extended_Pictographic}/u.test(segment))
        || /^\p{Extended_Pictographic}\p{Emoji_Modifier}/u.test(segment)
        || /^\p{Regional_Indicator}{2}$/u.test(segment)) {
        em += 1.05 + letterSpacingEm;
        continue;
      }
      for (const ch of segment) {
        if (/[\u200B-\u200F\u2060\uFE00-\uFE0F\uFEFF]|\p{Mn}|\p{Me}/u.test(ch)) continue;
        if (/\p{Mc}/u.test(ch)) em += 0.55 + letterSpacingEm;
        else if (textUnits(ch) === 2) em += 1.04 + letterSpacingEm;
        else if (/^[\x20-\x7e]$/u.test(ch)) em += 0.6 + letterSpacingEm;
        else em += 0.65 + letterSpacingEm;
      }
    }
    return em * fontSize;
  }

  const operationCaption = i18nText(locale, 'waterfall.operation');
  const firstVisible = axisLabels.find(label => label.visible);
  let operationCaptionOffset = 10;
  if (qualityProfile === 'showcase' && firstVisible) {
    const operationRight = layout.margin + renderedWaterfallSvgWidth(operationCaption, 10, 0.06);
    const conservativeOperationRight = layout.margin + conservativeWaterfallCaptionWidth(operationCaption, 10, 0.06);
    const firstTickLeft = firstVisible.x - renderedWaterfallSvgWidth(firstVisible.text, 10.5) / 2;
    const captionCrowdsTick = Math.ceil(operationRight) > Math.floor(firstTickLeft - 4);
    if (captionCrowdsTick && wf.layout?.width == null && !changeReview.active
        && Math.ceil(conservativeOperationRight) <= width - layout.margin) {
      // Use the spare row above the tick labels without changing the time axis.
      operationCaptionOffset = 28;
    } else if (captionCrowdsTick) {
      const key = 'waterfall.operation';
      const translations = wf.meta.translations;
      const { unknownKeys, placeholderMismatches } = validateTranslations(translations);
      const customCaption = Boolean(locale) && Object.hasOwn(translations ?? {}, key)
        && typeof translations[key] === 'string' && translations[key].length > 0
        && !unknownKeys.includes(key) && !placeholderMismatches.some(mismatch => mismatch.key === key);
      fail('waterfall/operation-caption-overlap', 'The waterfall operation heading crowds the first visible axis tick.',
        { path: customCaption ? `/meta/translations/${key}` : '/meta' },
        { operationRightPx: Math.ceil(operationRight), firstTickLeftPx: Math.floor(firstTickLeft), axisStartX: axisX0 },
        customCaption ? ['Shorten /meta/translations/waterfall.operation while preserving its meaning so it clears the first axis tick.']
          : ['Widen the span name column or shorten the operation heading so it clears the first axis tick.']);
      throwDiagnosticProblems('Waterfall validation failed', problems, { subject: { diagramType: 'waterfall' }, diagnostics: details });
    }
  }
  // ---- Rendering -----------------------------------------------------------------
  function measureHeader() {
    const evidence = i18nText(locale, `waterfall.evidence.${wf.meta.evidence}`);
    const evidenceW = Math.ceil(textUnits(evidence) * 10.5 * ADVANCE + 24);
    const tone = wf.meta.evidence === 'measured' ? 'backend' : 'messagebus';
    const wallText = i18nText(locale, 'waterfall.wall', { duration: formatDuration(wall) });
    const range = `${timeNumber(t0)} → ${timeNumber(t1)} ${unitLabel}`;
    const wallX = layout.margin + evidenceW + 14;
    const minimumHeaderRight = wallX
      + minimumRenderedTextWidth(wallText, 13, { tabularDigits: true })
      + 10 + minimumRenderedTextWidth(range, 13, { tabularDigits: true });
    const headerRight = Math.max(
      minimumHeaderRight,
      wallX + conservativeHeaderTextWidth(wallText, 13, { bold: true }) + 10 + conservativeHeaderTextWidth(range, 13),
    );
    return { evidence, evidenceW, tone, wallText, range, wallX, minimumHeaderRight, headerRight };
  }

  function renderHeader() {
    const { evidence, evidenceW, tone, wallText, range, wallX } = header;
    return `        <g data-waterfall-evidence="${esc(wf.meta.evidence)}">
          <rect x="${layout.margin}" y="14" width="${evidenceW}" height="22" rx="11" class="c-${tone}" stroke-width="1"/>
          <circle cx="${layout.margin + 11}" cy="25" r="3" class="t-${tone}"/>
          <text x="${layout.margin + evidenceW / 2 + 5}" y="29" class="t-${tone}" font-size="10.5" font-weight="700" text-anchor="middle">${esc(evidence)}</text>
        </g>
        <text data-waterfall-total="${wall}" x="${wallX}" y="29.5" class="t-primary wf-num" font-size="13" font-weight="700">${esc(wallText)}<tspan class="t-muted" font-weight="500" dx="10">${esc(range)}</tspan></text>`;
  }

  function renderAxis() {
    const lineY = rowsTop - 6;
    return [
      `        <text x="${layout.margin}" y="${lineY - operationCaptionOffset}" class="t-muted wf-caps" font-size="10" font-weight="700">${esc(operationCaption)}</text>`,
      `        <line x1="${axisX0}" y1="${lineY}" x2="${axisX1}" y2="${lineY}" class="wf-axis" stroke-width="1"/>`,
      ...ticks.map((tick, index) => `        <line x1="${tick.x}" y1="${lineY}" x2="${tick.x}" y2="${contentBottom}" class="wf-grid${index ? '' : ' wf-grid-origin'}" stroke-width="1"/>
        <line x1="${tick.x}" y1="${lineY - 4}" x2="${tick.x}" y2="${lineY}" class="wf-axis" stroke-width="1"/>
        ${axisLabels[index].visible ? `<text x="${axisLabels[index].x}" y="${lineY - 10}" class="t-muted wf-num" font-size="10.5" text-anchor="middle">${esc(axisLabels[index].text)}</text>` : ''}`),
    ].join('\n');
  }

  // Tree guides in the name column state the parent/child structure; the bars
  // themselves only ever state time.
  const dotX = (row) => layout.margin + diffGutter + row.depth * layout.indent + 4;

  function renderGuides() {
    const rowIndex = new Map(placed.map((row, index) => [row.id, index]));
    return placed.filter((row) => row.parent !== undefined).map((row) => {
      const parent = placed[rowIndex.get(row.parent)];
      const parentY = parent.y + layout.rowH / 2 + 6;
      const y = row.y + layout.rowH / 2;
      const x = dotX(parent);
      const guide = guideEdgeByChild.get(row.id);
      return `        <path ${focusEdgeAttrs(row.parent, row.id, undefined, row.index)}${changeEdgeAttrs(changeReview, guide)} d="M ${x} ${parentY} V ${y - 4} Q ${x} ${y} ${x + 4} ${y} H ${dotX(row) - 7}" class="wf-guide" stroke-width="1" fill="none"/>`;
    }).join('\n');
  }

  // A span with children is drawn as a tinted, outlined bracket over its time;
  // a span that does the work itself is a solid bar. Parent and child are never
  // added together, and the paint says which bars are inclusive summaries.
  function renderRow(row, order) {
    const parent = row.parent !== undefined ? placed.find((candidate) => candidate.id === row.parent) : null;
    const timing = `${timeNumber(row.start)}–${row.open ? '…' : timeNumber(row.end)} ${unitLabel} · ${row.label} · ${i18nText(locale, 'waterfall.share', { percent: percent(row.duration), total: formatDuration(wall) })}`;
    const service = serviceOf.get(row.id);
    const passport = { kind: row.tone, sublabel: [timing, row.detail].filter(Boolean).join(' — '), context: [service, parent?.name].filter(Boolean).join(' \u203a ') || undefined };
    const midY = row.y + layout.rowH / 2;
    const barY = midY - layout.barH / 2;
    const nameX = dotX(row) + 10;
    const paint = row.open ? 'wf-open' : row.parentBar ? 'wf-span' : 'wf-solid';
    const openTail = row.open ? `<path d="M ${row.x1 - 8} ${barY + 2} L ${row.x1 - 2} ${midY} L ${row.x1 - 8} ${barY + layout.barH - 2}" class="wf-open-edge t-${row.tone}" stroke-width="1.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/>` : '';
    const badge = row.change ? `\n          ${renderChangeBadge(row, { x: layout.margin + 7, y: midY, size: 'row' })}` : '';
    return `        <g ${focusNodeAttrs(row.id, row.name, passport, locale)}${changeNodeAttrs(changeReview, row)} data-waterfall-start="${row.start}" data-waterfall-end="${row.open ? '' : row.end}" data-waterfall-duration="${row.duration}" data-waterfall-depth="${row.depth}" data-waterfall-status="${row.status}"${service ? ` data-waterfall-service="${esc(service)}"` : ''}>
          ${focusNodeTitle(row.name, passport)}
          <rect x="${layout.margin - 8}" y="${row.y + 1}" width="${width - layout.margin * 2 + 16}" height="${layout.rowH - 2}" rx="6" class="c-mask wf-row${order % 2 ? ' wf-row-alt' : ''}"/>
          <rect x="${row.x0}" y="${barY}" width="${row.width}" height="${layout.barH}" rx="${Math.min(4, row.width / 2)}" class="c-${row.tone} ${paint}"${animateAttr(wf.meta, 'node', order)} stroke-width="1.2"/>
          ${openTail}
          <circle cx="${dotX(row)}" cy="${midY}" r="${row.depth ? 3.5 : 4.5}" class="t-${row.tone} wf-dot"/>
          <text data-node-label="" x="${nameX}" y="${midY + 4.3}" class="t-primary" font-size="${layout.nameFont}" font-weight="${row.depth ? (row.parentBar ? 650 : 500) : 750}">${esc(row.name)}</text>
          <text x="${row.x1 + LABEL_GAP}" y="${midY + 3.8}" class="${row.parentBar ? 't-primary' : 't-muted'} wf-num" font-size="${layout.durationFont}" font-weight="${row.parentBar ? 700 : 600}">${esc(row.label)}</text>${badge}
        </g>`;
  }

  function legendSwatch(entry) {
    const changeSwatch = renderChangeLegendSwatch(entry);
    if (changeSwatch) return changeSwatch;
    const paint = entry.kind === 'incomplete' ? 'wf-open' : 'wf-solid';
    return `<rect x="${entry.x}" y="${entry.baseline - 10}" width="14" height="10" rx="2.5" class="c-${entry.tone} ${paint}" stroke-width="1.2"/>`;
  }

  function legendLayout() {
    return {
      x: layout.margin, baselineY: height - 16, width: width - layout.margin * 2,
      fontSize: layout.legendFont, minTitleY: contentBottom + 8, diagramType: 'waterfall',
      widthRepair: ({ entry, widestEntry, minimumWidth }) => {
        // Duration labels can add canvas width. Find the first axis that fits
        // the legend using width alone before measuring the full canvas.
        const targetCanvasW = minimumWidth + layout.margin * 2;
        const guaranteedAxisWidth = Math.max(360, Math.ceil(targetCanvasW - minimumCanvasOverhead));
        const maxReadableCanvasW = maxWideReaderCanvasWidth(layout.nameFont);
        const showcase = qualityProfile === 'showcase';
        let lower = 360;
        let upper = showcase
          ? Math.min(guaranteedAxisWidth, maxReadableCanvasW - minimumCanvasOverhead) : guaranteedAxisWidth;
        while (lower < upper && Number.isSafeInteger(upper)) {
          const mid = lower + Math.floor((upper - lower) / 2);
          if (canvasWidthAt(mid) >= targetCanvasW) upper = mid;
          else lower = mid + 1;
        }
        const axisWidth = !Number.isSafeInteger(upper) || (showcase && (targetCanvasW > maxReadableCanvasW
          || lower > upper || canvasWidthAt(lower) < targetCanvasW)) ? guaranteedAxisWidth : lower;
        let readableWidth, probes;
        if (showcase) {
          ({ readableWidth, probes } = findReadableLegendAxisWidth({
            axisWidth, canvasOverhead: minimumCanvasOverhead, measureCanvas,
            sourceTextPx: layout.nameFont, readerMinimumTextPx: READER_MIN_TEXT,
            minimumCanvasHeight: contentBottom + layout.margin + 34,
          }));
        } else {
          const candidate = measureCanvas(axisWidth);
          readableWidth = candidate.canvasFinite && candidate.legendFits ? axisWidth : null;
        }
        const hasWidth = readableWidth !== null;
        const limitingEntry = hasWidth ? entry : widestEntry;
        const translationKey = limitingEntry.kind.startsWith('change-')
          ? `legend.change.${limitingEntry.kind.slice('change-'.length)}` : `legend.waterfall.${limitingEntry.kind}`;
        const sourcePaths = limitingEntry.owners
          ? raw.flatMap((span, index) => limitingEntry.owners.includes(span.service) ? [`/spans/${index}/service`] : [])
          : wf.meta.translations?.[translationKey] === limitingEntry.label
            ? [`/meta/translations/${translationKey}`] : [];
        const serviceOnlyLegend = legendEntries.every(item => Boolean(item.owners));
        const hiddenPlacement = !hasWidth && serviceOnlyLegend && limitingEntry.owners && wf.meta?.legend?.mode !== 'hidden'
          ? chooseWaterfallPlacement([]) : null;
        const canHideServiceLegend = Boolean(hiddenPlacement?.canvasFinite && Number.isFinite(scaleFor(hiddenPlacement.axisWidth))
          && (!showcase || meetsDesktopReadabilityFloor(hiddenPlacement.viewBox, layout.nameFont, READER_MIN_TEXT)));
        const result = {
          entry: limitingEntry,
          subject: { path: sourcePaths[0] ?? '/layout/width' },
          evidence: {
            sourcePaths, minimumLegendWidthPx: minimumWidth, candidateAxisWidthPx: readableWidth ?? axisWidth,
            ...(probes === undefined ? {} : { legendWidthProbes: probes }),
          },
          supportedFixes: hasWidth
            ? [`Set /layout/width to ${readableWidth} if the time axis can grow. This fits every legend entry.`]
            : sourcePaths[0]?.startsWith('/meta/translations/')
              ? [`Shorten ${sourcePaths[0]} while preserving its meaning.`
                + (showcase ? ' Widening the axis enough to fit the full legend would make span text too small.' : '')]
              : canHideServiceLegend
                ? ['Set /meta/legend/mode to "hidden" if a visible color key is optional; each span still exposes its service.'] : [],
        };
        if (discoverFixes && (hasWidth || canHideServiceLegend)) {
          let edit;
          if (hasWidth) {
            edit = !wf.layout ? { op: 'add', path: '/layout', value: { width: readableWidth } }
              : { op: wf.layout.width === undefined ? 'add' : 'replace', path: '/layout/width', value: readableWidth };
          } else {
            const legend = wf.meta?.legend;
            edit = !legend ? { op: 'add', path: '/meta/legend', value: { mode: 'hidden' } }
              : { op: legend.mode === undefined ? 'add' : 'replace', path: '/meta/legend/mode', value: 'hidden' };
          }
          const changes = [edit];
          const probe = referenceProbe(wf, 'spans', compileWaterfall, {
            template, sourceEvidence, qualityProfile, discoverFixes, hasVisibleLegend: hasWidth,
          });
          if (probe(changes, applyRepairChanges)) {
            addVerifiedSceneRepair(wf, [result], {
              kind: hasWidth ? 'optional-layout-width' : 'optional-hidden-legend', changes,
              condition: hasWidth ? 'If the time axis can grow, ' : 'If a visible service key is optional, ',
            });
          }
        }
        return result;
      },
    };
  }

  const SOLID_TONES = ['frontend', 'backend', 'database', 'cloud', 'messagebus', 'security', 'external'];

  function renderSvg() {
    return `      <svg viewBox="0 0 ${viewBox[0]} ${viewBox[1]}" ${svgRootAttrs(wf.meta, qualityProfile, rendererEnv().ARCHIFY_QUALITY_PROFILE)} data-motion-choreography="replay" data-waterfall-ui="" data-waterfall-unit="${esc(unit)}" data-reader-fit="width-first" data-reader-min-text="${READER_MIN_TEXT}">
${svgAccessibleText(wf.meta, 'waterfall')}
${renderDefinitions()}
        <style>
          svg[data-waterfall-ui] .wf-axis { stroke: var(--text-dim); }
          svg[data-waterfall-ui] .wf-grid { stroke: var(--lane-stroke); stroke-dasharray: 2 4; opacity: .7; }
          svg[data-waterfall-ui] .wf-grid-origin { stroke-dasharray: none; opacity: .9; }
          svg[data-waterfall-ui] .wf-row { fill: transparent; }
          svg[data-waterfall-ui] .wf-row-alt { fill: var(--lane-fill); fill-opacity: 1; opacity: .7; }
          svg[data-waterfall-ui] .wf-guide { stroke: var(--lane-stroke); }
          svg[data-waterfall-ui] .wf-span { fill-opacity: .9; }
          svg[data-waterfall-ui] .wf-open { stroke-dasharray: 3 2.5; fill-opacity: .6; }
          svg[data-waterfall-ui] .wf-open-edge { fill: none !important; }
          svg[data-waterfall-ui] .wf-num { font-variant-numeric: tabular-nums; }
          svg[data-waterfall-ui] .wf-caps { letter-spacing: .06em; }
          svg[data-waterfall-ui] .wf-solid { stroke: none; }
          /* Thin bars stay crisp: the classic preset's card shadow blurs their edges. */
          svg[data-waterfall-ui] [data-node-id] > rect { filter: none !important; }
${SOLID_TONES.map((tone) => `          svg[data-waterfall-ui] .wf-solid.c-${tone} { fill: var(--${tone}-stroke); }
          svg[data-waterfall-ui] .wf-open-edge.t-${tone} { stroke: var(--${tone}-stroke); }`).join('\n')}${changeReview.active ? `
          svg[data-waterfall-ui] [data-node-id][data-change="added"] > .wf-row { fill: color-mix(in srgb, var(--backend-fill) 32%, transparent); opacity: 1; }
          svg[data-waterfall-ui] [data-node-id][data-change="modified"] > .wf-row { fill: color-mix(in srgb, var(--cloud-fill) 32%, transparent); opacity: 1; }
          svg[data-waterfall-ui] [data-node-id][data-change="removed"] > .wf-row { fill: color-mix(in srgb, var(--security-fill) 32%, transparent); opacity: 1; }
          svg[data-waterfall-ui] [data-node-id][data-change="added"] > :is(.wf-solid, .wf-span, .wf-open) { stroke: var(--backend-stroke); stroke-width: 1.75; }
          svg[data-waterfall-ui] [data-node-id][data-change="modified"] > :is(.wf-solid, .wf-span, .wf-open) { stroke: var(--cloud-stroke); stroke-width: 1.75; }
          svg[data-waterfall-ui] [data-node-id][data-change="removed"] > :is(.wf-solid, .wf-span, .wf-open) { stroke: var(--security-stroke); stroke-width: 1.6; stroke-dasharray: 0.1,3.4; stroke-linecap: round; }
          svg[data-waterfall-ui] path.wf-guide[data-edge-from][data-change="added"] { stroke: var(--backend-stroke); stroke-width: 1.75; }
          svg[data-waterfall-ui] path.wf-guide[data-edge-from][data-change="modified"] { stroke: var(--cloud-stroke); stroke-width: 1.75; }
          svg[data-waterfall-ui] path.wf-guide[data-edge-from][data-change="removed"] { stroke: var(--security-stroke); stroke-width: 1.6; stroke-dasharray: 0.1,3.4; stroke-linecap: round; }` : ''}
          svg[data-waterfall-ui] [data-node-id][data-emphasis] > :is(.wf-solid, .wf-span, .wf-open) { stroke-width: 2.4; }
        </style>

        <!-- Background Grid -->
        <rect width="100%" height="100%" fill="url(#grid)" />

${renderHeader()}

        <!-- Time axis (bar position and length come only from recorded timing) -->
${renderAxis()}

        <!-- Parent / child guides -->
${renderGuides()}

        <!-- Spans, depth-first by start time -->
${placed.map(renderRow).join('\n')}

        <!-- Legend -->
${legendEntries.length ? renderResolvedLegend({ entries: legendEntries, locale, layout: legendLayout(), renderSwatch: legendSwatch }) : ''}
      </svg>`;
  }

  function buildLayoutReport() {
    return {
      ok: true,
      diagram_type: 'waterfall',
      unit,
      viewBox,
      origin: t0,
      wall,
      pxPerUnit: scale,
      axis: { x0: axisX0, x1: axisX1 },
      ticks,
      rows: placed.map((row) => ({ id: row.id, parent: row.parent ?? null, depth: row.depth, start: row.start, end: row.end, open: row.open, x0: row.x0, x1: row.x1, y: row.y, label: row.label, placement: row.placement })),
    };
  }

  return { renderSvg, buildLayoutReport, hasVisibleLegend: legendEntries.length > 0 && wf.meta?.legend?.mode !== 'hidden' };
}

export async function renderFile() {
  const runtime = rendererContext() ?? process;
  const layoutJsonMode = runtime.argv.includes('--layout-json');
  const cliArgs = runtime.argv.filter((arg) => arg !== '--layout-json');
  const { diagram: wf, template, outPath, sourceEvidence, sourceWarnings } = loadDiagram({
    rendererDir: path.dirname(fileURLToPath(import.meta.url)),
    diagramType: 'waterfall',
    defaultExample: 'checkout-request.waterfall.json',
    argv: cliArgs,
  });
  const { renderSvg, buildLayoutReport } = compileWaterfall(wf, {
    template, sourceEvidence, qualityProfile: rendererEnv().ARCHIFY_QUALITY_PROFILE || wf.meta?.quality_profile,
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
      diagramType: 'waterfall',
      meta: wf.meta,
      svg: renderSvg(),
      cards: wf.cards,
      sourceEvidence,
      diagram: wf,
      layoutReport: buildLayoutReport,
    });
  }
}

if (sameEntry(process.argv[1], fileURLToPath(import.meta.url)).status === 'match') {
  await renderFile();
}
