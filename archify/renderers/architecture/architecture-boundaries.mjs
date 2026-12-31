import { gridBoundaryInsets, gridMargin } from './grid-metrics.mjs';
import { asArray, isFinitePoint, segmentIntersectsRect, rectsOverlap } from '../shared/geometry.mjs';
import { maskCoversArrowhead } from '../shared/arrowhead.mjs';
import { boundaryInsets } from './automatic-placement.mjs';
import { BYPASS_CLEARANCE } from './routing-geometry.mjs';
import { textUnits } from '../shared/utils.mjs';
import { fitCardText } from '../shared/text-fit.mjs';
import { inlineLegendTitleWidth, legendFootprint } from '../shared/legend.mjs';
import { changeFrameBadgeWidth } from '../shared/change-marks.mjs';
import { minimumReadableSourceTextPx } from '../shared/desktop-readability.mjs';

export function rectContains(outer, inner) {
  const epsilon = 1e-9;
  return outer.x <= inner.x + epsilon
    && outer.y <= inner.y + epsilon
    && outer.x + outer.width + epsilon >= inner.x + inner.width
    && outer.y + outer.height + epsilon >= inner.y + inner.height;
}

export const layout = {
  defaultW: 120,
  defaultH: 60,
  margin: gridMargin,
  boundaryLabelClearance: 4,
  boundaryLabelFontPreferred: 9,
  boundaryLabelFontMinimum: 6,
  boundaryLabelMaskHeight: 16,
  boundaryLabelRailGap: 2,
  boundaryLabelFrameInset: 4,
  automaticTitleGap: 10,
  nestedFrameGap: 18,
  legendH: 28,
};

function boundaryLabelWidth(label, fontSize, padding = 10) {
  return Math.max(30, textUnits(label) * fontSize * 0.6 + padding);
}

export function measureBoundaryTitle(boundary, minimumFontSize) {
  const straddlesTop = Boolean(boundary.straddlesTop);
  const pillPad = straddlesTop ? 32 : 10;
  const availableWidth = Math.max(0, boundary.width - layout.boundaryLabelFrameInset * 2);
  const units = textUnits(boundary.label);
  const fitted = units > 0
    ? (availableWidth - pillPad) / (units * 0.6)
    : layout.boundaryLabelFontPreferred;
  const preferredFontSize = Math.max(boundary.titleFont ?? layout.boundaryLabelFontPreferred, minimumFontSize);
  const fontSize = Math.max(
    minimumFontSize,
    Math.min(preferredFontSize, fitted),
  );
  const desiredWidth = boundaryLabelWidth(boundary.label, fontSize, pillPad);
  const width = Math.min(availableWidth, desiredWidth);
  if (straddlesTop) {
    const height = Math.max(24, Math.ceil(fontSize + 12));
    const centeredX = boundary.x + Math.max(layout.boundaryLabelFrameInset, (boundary.width - width) / 2);
    return {
      x: centeredX,
      y: boundary.y - height / 2,
      width,
      height,
      fontSize,
      minimumFontSize,
      baselineOffset: height / 2 + fontSize * 0.35,
      availableWidth,
      minimumWidth: boundaryLabelWidth(boundary.label, minimumFontSize, pillPad),
      straddlesTop: true,
    };
  }
  const height = Math.max(layout.boundaryLabelMaskHeight, Math.ceil(fontSize + 7));
  // Spend spare title-rail space above the first card without moving the
  // frame into a neighboring lane when the desktop font floor grows.
  const space = boundary.memberTop - boundary.y - layout.boundaryLabelFrameInset - height;
  const gap = Math.max(layout.boundaryLabelClearance, Math.min(boundary.titleGap, space));
  return {
    x: boundary.x + layout.boundaryLabelFrameInset,
    y: boundary.memberTop - gap - height,
    width,
    height,
    fontSize,
    minimumFontSize,
    baselineOffset: fontSize + 4,
    availableWidth,
    minimumWidth: boundaryLabelWidth(boundary.label, minimumFontSize),
  };
}

let titleWords;

// A centred entrance and exits can divide both title rails. Keep the
// font size and fit two complete lines in the existing top inset.
function wrappedTitle(boundary, title) {
  const { fontSize } = title;
  const lineHeight = Math.ceil(fontSize + 2);
  const height = 2 * lineHeight + 2;
  const y = boundary.memberTop - layout.boundaryLabelClearance - height;
  if (!Number.isFinite(y) || y < boundary.y + layout.boundaryLabelRailGap || !boundary.label) return;
  const measure = line => fitCardText(line, Infinity, fontSize, fontSize).advance;
  if (measure(boundary.label) > 2 * (title.width - 10)) return;
  titleWords ??= new Intl.Segmenter(undefined, { granularity: 'word' });
  let best;
  for (const { index } of titleWords.segment(boundary.label)) {
    const lines = [boundary.label.slice(0, index), boundary.label.slice(index)];
    if (lines.some(line => textUnits(line.trim()) <= 2) || /^\p{P}/u.test(lines[1].trimStart())) continue;
    const width = Math.max(30, Math.ceil(Math.max(...lines.map(measure))) + 10);
    if (width >= (best?.width ?? title.width)) continue;
    best = { ...title, y, width, height, lines, lineHeight, baselineOffset: lineHeight };
  }
  return best;
}

function horizontalOverlap(left, right) {
  return left.x < right.x + right.width && left.x + left.width > right.x;
}

export const boundaryRadius = boundary => boundary.kind === 'security-group' ? 8 : 12;

export const forRouting = boundaries => boundaries.map(boundary => ({
  ...boundary,
  radius: boundaryRadius(boundary),
}));

// ---- Boundaries computed from the `wraps` id list ---------------------------

function boundaryRect(boundary, boxes, {
  enforcesBoundaryTitleComposition, whollyInferred, internalRoutes, adaptiveGrid, fitCanvas, changeMarkedDiagram,
}) {
  const members = asArray(boundary.wraps).map((id) => boxes.get(id)).filter(Boolean);
  if (!members.length || members.some(({ x, y, width, height }) => !isFinitePoint(x, y, width, height))) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const member of members) {
    minX = Math.min(minX, member.x);
    minY = Math.min(minY, member.y);
    maxX = Math.max(maxX, member.x + member.width);
    maxY = Math.max(maxY, member.y + member.height);
  }
  const { side: pad, top, bottom } = adaptiveGrid ? gridBoundaryInsets(boundary.pad)
    : boundaryInsets(boundary.pad, enforcesBoundaryTitleComposition);
  // Once a bypass has a lane around an intervening card, its turns are
  // also contents of the frame. Leave the top title rail above that lane.
  if (internalRoutes && whollyInferred && boundary.pad === undefined) {
    const bottomOfCards = maxY;
    for (const { relation, points } of internalRoutes) {
      if (!boundary.wraps.includes(relation.from) || !boundary.wraps.includes(relation.to)) continue;
      for (const [x, y] of points.slice(1, -1)) {
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
        minY = Math.min(minY, y);
        if (y > bottomOfCards) maxY = Math.max(maxY, y, bottomOfCards + BYPASS_CLEARANCE);
      }
    }
  }
  const x = fitCanvas ? Math.max(0, minX - pad) : minX - pad;
  const y = fitCanvas ? Math.max(0, minY - top) : minY - top;
  const straddlesTop = Boolean(
    adaptiveGrid && boundary.kind === 'region' && boundary.pad === undefined && !changeMarkedDiagram && y >= 14,
  );
  return {
    ...boundary, x, y,
    width: maxX + pad - x,
    height: maxY + bottom - y,
    memberTop: minY,
    ...(adaptiveGrid && boundary.pad === undefined ? { titleFont: straddlesTop ? 12 : 11 } : {}),
    ...(straddlesTop ? { straddlesTop: true } : {}),
    titleGap: (whollyInferred || adaptiveGrid) && boundary.pad === undefined ? layout.automaticTitleGap : layout.boundaryLabelClearance,
  };
}

function containNestedBoundaryFrames(boundaries, { whollyInferred, requiresNestedBoundaryMembership }) {
  if (!whollyInferred || boundaries.length < 2) return boundaries;
  const entries = boundaries.map(boundary => ({ boundary, members: new Set(boundary.wraps) }));
  const innerFirst = [...entries].sort((a, b) => a.members.size - b.members.size);
  for (const child of innerFirst) {
    for (const parent of entries) {
      if (child.members.size >= parent.members.size) continue;
      if (![...child.members].every(id => parent.members.has(id))) continue;
      const outer = parent.boundary;
      const inner = child.boundary;
      // Explicit padding keeps the deployment profile's existing overflow repair only.
      const autoPad = outer.pad === undefined;
      if (!autoPad && (!requiresNestedBoundaryMembership || rectContains(outer, inner))) continue;
      const gap = autoPad ? layout.nestedFrameGap : 2 * layout.boundaryLabelFrameInset;
      const titleSpace = layout.boundaryLabelFrameInset + layout.boundaryLabelMaskHeight + outer.titleGap;
      // Treat the child frame as content so the parent's title clears its top edge.
      const memberTop = autoPad ? Math.min(outer.memberTop, inner.y) : outer.memberTop;
      const x = Math.min(outer.x, inner.x - gap);
      const y = Math.min(outer.y, inner.y - (autoPad ? titleSpace : gap));
      const right = Math.max(outer.x + outer.width, inner.x + inner.width + gap);
      const bottom = Math.max(outer.y + outer.height, inner.y + inner.height + gap);
      parent.boundary = { ...outer, x, y, width: right - x, height: bottom - y, memberTop };
    }
  }
  return entries.map(entry => entry.boundary);
}

export function frameBounds(frames, boxes, options) {
  const bounds = frames.map((boundary, authoredIndex) =>
    boundaryRect({ ...boundary, authoredIndex }, boxes, options));
  return containNestedBoundaryFrames(bounds.filter(Boolean), options);
}

export function createBoundaryLayout({
  enforcesBoundaryTitleComposition, requiresNestedBoundaryMembership, architectureLegendEntries, arch,
  whollyInferred, changeMarkedDiagram, adaptiveGrid,
}) {
  // Fixed canvases diagnose authored overflow. Fully automatic placement
  // refits the cards as a group before routing. Otherwise keep the anchors
  // and spend only the padding that fits above and to their left.
  const fitCanvas = !arch?.meta?.viewBox && !whollyInferred;
  // Longer role descriptions need the same translated title allowance as
  // final placement. Keep the established padding for other grids.
  const inlineTitleWidth = adaptiveGrid && architectureLegendEntries.some(entry => entry.roleLabel)
    ? inlineLegendTitleWidth(arch.meta.locale) : adaptiveGrid ? 62 : 0;
  function autoViewBoxFor(boxes, candidateBoundaries, extraRects) {
    let maxX = 0;
    let maxY = 0;
    for (const rects of [boxes.values(), candidateBoundaries, extraRects]) {
      for (const rect of rects) {
        if (!isFinitePoint(rect.x, rect.y, rect.width, rect.height)) continue;
        maxX = Math.max(maxX, rect.x + rect.width);
        maxY = Math.max(maxY, rect.y + rect.height);
      }
    }
    const rightMargin = adaptiveGrid && candidateBoundaries.length ? 22 : layout.margin;
    let width = Math.ceil(maxX + rightMargin);
    let footprint = legendFootprint(architectureLegendEntries, {
      width: Math.max(1, width - layout.margin * 2),
      inlineTitleWidth,
    });
    if (footprint.minWidth > width - layout.margin * 2) {
      width = Math.ceil(footprint.minWidth + layout.margin * 2);
      footprint = legendFootprint(architectureLegendEntries, {
        width: width - layout.margin * 2,
        inlineTitleWidth,
      });
    }
    const bottomReserve = adaptiveGrid && architectureLegendEntries.length
      ? 58 + footprint.extraHeight
      : layout.margin + layout.legendH + footprint.extraHeight;
    return [
      width,
      Math.ceil(maxY + bottomReserve),
    ];
  }

  function resolvedViewBoxWidth(boxes, candidateBoundaries, connectionGeometry) {
    if (Array.isArray(arch.meta?.viewBox) && Number.isFinite(arch.meta.viewBox[0])) {
      return arch.meta.viewBox[0];
    }
    return autoViewBoxFor(boxes, candidateBoundaries, connectionGeometry)[0];
  }

  function expandBoundaryForReadableTitle(boundary, minimumFontSize) {
    if (!enforcesBoundaryTitleComposition) return boundary;
    const requiredWidth = boundaryLabelWidth(boundary.label, minimumFontSize)
      + layout.boundaryLabelFrameInset * 2;
    const extra = Math.max(0, requiredWidth - boundary.width);
    if (!extra) return boundary;
    return {
      ...boundary,
      x: Math.max(0, boundary.x - extra / 2),
      width: boundary.width + extra,
    };
  }

  // A route through a title disappears under its mask and reads as struck-through
  // text. Keep a clear title in place and favour the centre of the rail
  // over squeezing an automatic badge against the next entrance.
  function slideTitleOffRoutes(boundary, title, placedTitles, {
    titleRouteSegments, boxes, connectionLabels, arrowBounds = [], allowBottomRail = whollyInferred || changeMarkedDiagram,
    clearsInk,
  }) {
    if (!enforcesBoundaryTitleComposition && !changeMarkedDiagram) return;
    const badgeWidth = changeFrameBadgeWidth(boundary);
    const roomyRail = whollyInferred || adaptiveGrid;
    const obstacles = [...placedTitles, ...boxes.values(), ...connectionLabels];
    const clear = (x, y, shape) => {
      const rect = { x, y, width: shape.width + badgeWidth, height: shape.height };
      return !titleRouteSegments.some((segment) => segmentIntersectsRect(segment, rect, 2))
        && !arrowBounds.some(bounds => rectsOverlap(rect, bounds, layout.boundaryLabelClearance))
        && !obstacles.some((other) => rectsOverlap(rect, other))
        && (!clearsInk || clearsInk(rect));
    };
    const inset = adaptiveGrid ? 12 : layout.boundaryLabelFrameInset;
    const left = boundary.x + inset;
    const endOfRail = boundary.x + boundary.width - inset - badgeWidth;
    // A rail can have a wide clear interval between two outgoing routes
    // even when the left, centre and right positions are all occupied.
    function gapOnRail(y, shape = title, bottom = false) {
      const footprint = shape.width + badgeWidth;
      const right = endOfRail - shape.width;
      const centre = (left + right) / 2;
      const anchors = bottom ? [left, centre, right] : [shape.x];
      const fits = x => clear(x, y, shape);
      if (!roomyRail && fits(anchors[0])) return anchors[0];
      // Project only the ink crossing this rail onto its horizontal axis.
      // A nearby pill or arrowhead also needs room alongside the badge.
      const captionGap = 12;
      const blockers = [];
      for (const { start, end } of titleRouteSegments) {
        if (Math.max(start[1], end[1]) < y - 2 || Math.min(start[1], end[1]) > y + shape.height + 2) continue;
        blockers.push({ low: Math.min(start[0], end[0]), high: Math.max(start[0], end[0]), gap: BYPASS_CLEARANCE });
      }
      for (const label of [...connectionLabels, ...arrowBounds]) {
        const inset = roomyRail ? captionGap : 0;
        if (label.y >= y + shape.height + inset || label.y + label.height + inset <= y) continue;
        blockers.push({ low: label.x, high: label.x + label.width, gap: captionGap });
      }
      const slots = limit => [right, ...blockers.flatMap(({ low, high, gap }) => [
        high + Math.min(limit, gap), low - Math.min(limit, gap) - footprint,
      ])].filter(x => x >= left && x <= right).sort((a, b) => a - b);
      if (roomyRail && left <= right) {
        for (const limit of [BYPASS_CLEARANCE, 14]) {
          const roomy = x => blockers.every(({ low, high, gap }) =>
            Math.max(x - high, low - x - footprint) >= Math.min(limit, gap)) && fits(x);
          // The final route pass can free the original left inset after a
          // provisional label pushed the title towards the centre.
          if (adaptiveGrid) {
            if (roomy(centre)) return centre;
            // Pick the valid clear position closest to exact geometric center
            // (minimal nudge past any crossing vertical connector rather than
            // jumping all the way to the leftmost interval).
            const intervalSlots = slots(limit);
            const ends = [left, ...intervalSlots];
            const midpoints = ends.slice(1).map((x, i) => (x + ends[i]) / 2);
            const candidates = [...intervalSlots, ...midpoints, left, right]
              .filter(roomy)
              .sort((a, b) => Math.abs(a - centre) - Math.abs(b - centre));
            if (candidates.length) return candidates[0];
          }
          const preferred = [left, anchors[0], centre].find(roomy) ?? slots(limit).find(roomy);
          if (preferred !== undefined) return preferred;
        }
      }
      // A constrained rail can still fit the original collision-free badge.
      return anchors.find(fits) ?? slots(8).find(fits);
    }
    const x = gapOnRail(title.y);
    if (x !== undefined) {
      title.x = x;
      return;
    }
    if (!allowBottomRail) return;
    // Wide titles sometimes cannot fit on either side of a route on the top
    // rail. Try the unused bottom inset before changing the frame's footprint.
    const bottomRail = boundary.y + boundary.height - title.height - layout.boundaryLabelRailGap;
    const bottomX = gapOnRail(bottomRail, title, true);
    if (bottomX !== undefined) {
      title.x = bottomX;
      title.y = bottomRail;
      delete title.straddlesTop;
      return;
    }
    if (!clearsInk || changeMarkedDiagram) return;
    const wrapped = wrappedTitle(boundary, title);
    if (!wrapped) return;
    // A shifted title can fit back at the inset even when the blocker
    // offsets would put its shorter, wrapped mask outside the frame.
    const wrappedX = gapOnRail(wrapped.y, wrapped)
      ?? (clear(left, wrapped.y, wrapped) ? left : undefined);
    if (wrappedX !== undefined) {
      Object.assign(title, wrapped, { x: wrappedX });
      delete title.straddlesTop;
    }
  }

  function layoutBoundaryTitles(rawBoundaries, minimumFontSize, scene) {
    const placedTitles = [];
    const measured = new Map();
    const ordered = rawBoundaries
      .map((boundary, index) => ({ boundary, index }))
      .sort((left, right) => {
        const areaDelta = left.boundary.width * left.boundary.height
          - right.boundary.width * right.boundary.height;
        return areaDelta || left.index - right.index;
      });

    for (const entry of ordered) {
      const { index } = entry;
      let boundary = expandBoundaryForReadableTitle(entry.boundary, minimumFontSize);
      const title = measureBoundaryTitle(boundary, minimumFontSize);
      let guard = 0;
      while (guard < rawBoundaries.length + scene.boxes.size + 1) {
        guard += 1;
        const blockers = [
          ...placedTitles,
          ...scene.boxes.values(),
        ].filter((candidate) => horizontalOverlap(title, candidate) && rectsOverlap(title, candidate));
        if (!blockers.length) break;
        title.y = blockers.reduce(
          (min, blocker) => Math.min(min, blocker.y - layout.boundaryLabelRailGap - title.height),
          Infinity,
        );
        delete title.straddlesTop;
      }
      // The top rail can run out of space even after reducing its inset,
      // e.g. a pinned card or multiple titles stacked over the same card.
      if (fitCanvas && title.y < layout.boundaryLabelFrameInset) {
        const inset = layout.boundaryLabelFrameInset;
        title.y = boundary.y + boundary.height - title.height - inset;
        delete title.straddlesTop;
        for (const blocker of [...scene.boxes.values(), ...placedTitles].sort((a, b) => a.y - b.y)) {
          if (rectsOverlap(title, blocker, inset)) title.y = blocker.y + blocker.height + inset;
        }
        boundary = { ...boundary, height: Math.max(boundary.height, title.y + title.height + inset - boundary.y) };
      }
      slideTitleOffRoutes(boundary, title, placedTitles, scene);
      placedTitles.push(title);
      measured.set(index, { boundary, title });
    }

    const measuredFrames = rawBoundaries.map((_boundary, index) => {
      const { boundary, title } = measured.get(index);
      const bottom = boundary.y + boundary.height;
      // Profile-less schema-v1 inputs keep their legacy boundary geometry. A
      // quality profile opts into the stricter title-composition contract and
      // may expand the frame to contain an adapted title rail. A straddling
      // region title intentionally centers on the top border line.
      const y = enforcesBoundaryTitleComposition && !title.straddlesTop
        ? Math.min(boundary.y, title.y - layout.boundaryLabelFrameInset)
        : boundary.y;
      return {
        ...boundary,
        y,
        height: bottom - y,
        title,
      };
    });
    // Resolve stacked titles first. Otherwise the parent of a moved
    // title can take its old slot and obscure exactly the same arrow.
    if (scene.fixedMarkers?.length) {
      const retry = { ...scene, allowBottomRail: true, arrowBounds: scene.fixedMarkers.map(marker => marker.bounds) };
      for (const frame of measuredFrames) {
        if (scene.fixedMarkers.some(marker => maskCoversArrowhead(frame.title, marker))) {
          slideTitleOffRoutes(frame, frame.title, placedTitles.filter(title => title !== frame.title), retry);
        }
      }
    }
    return containNestedBoundaryFrames(measuredFrames, { whollyInferred, requiresNestedBoundaryMembership });
  }

  // ---- Routing state ----------------------------------------------------------
  // Initialized before the boundary-title work below: connection label rects are
  // part of the derived canvas, so the title convergence must measure the same
  // width the diagram actually renders into (a title sized for a narrower canvas
  // would fall below the desktop-readability floor once labels grow it). Routing
  // reads components, connections and the member-derived boundary frames (so an
  // automatic route never borrows a frame border as its corridor), never the
  // title-expanded frames or the viewBox.
  const boundsFor = (boxes, internalRoutes) => frameBounds(asArray(arch.boundaries), boxes, {
    enforcesBoundaryTitleComposition, whollyInferred, requiresNestedBoundaryMembership, internalRoutes,
    adaptiveGrid, fitCanvas, changeMarkedDiagram,
  });

  function resolveBoundaryTitles(scene, connectionGeometry, rawBoundaries) {
    const { boxes } = scene;
    if (!enforcesBoundaryTitleComposition || rawBoundaries.length === 0) {
      return {
        boundaries: layoutBoundaryTitles(rawBoundaries, layout.boundaryLabelFontMinimum, scene),
        readabilityProblem: null,
      };
    }

    const maximumIterations = 32;
    const minimumFontSizeBuffer = 1e-6;
    let candidateBoundaries = rawBoundaries;
    for (let iteration = 0; iteration < maximumIterations; iteration += 1) {
      const budgetViewBoxWidth = resolvedViewBoxWidth(boxes, candidateBoundaries, connectionGeometry);
      const minimumFontSize = Math.max(
        layout.boundaryLabelFontMinimum,
        minimumReadableSourceTextPx(budgetViewBoxWidth) + minimumFontSizeBuffer,
      );
      const nextBoundaries = layoutBoundaryTitles(rawBoundaries, minimumFontSize, scene);
      const finalViewBoxWidth = resolvedViewBoxWidth(boxes, nextBoundaries, connectionGeometry);
      const finalMinimumFontSize = Math.max(
        layout.boundaryLabelFontMinimum,
        minimumReadableSourceTextPx(finalViewBoxWidth),
      );
      if (minimumFontSize >= finalMinimumFontSize) {
        return { boundaries: nextBoundaries, readabilityProblem: null };
      }
      candidateBoundaries = nextBoundaries;
    }

    const finalViewBoxWidth = resolvedViewBoxWidth(boxes, candidateBoundaries, connectionGeometry);
    return {
      boundaries: candidateBoundaries,
      readabilityProblem: `[composition/desktop-readability] Boundary title layout did not converge after ${maximumIterations} iterations for the final ${finalViewBoxWidth}px viewBox — shorten boundary labels, provide a wider authored viewBox, or move wrapped components closer to the left edge.`,
    };
  }

  return { autoViewBoxFor, slideTitleOffRoutes, boundsFor, resolveBoundaryTitles };
}
