import { cachedNormalizedRoutePoints } from './route-shape-cache.mjs';
import { rectsOverlap, segmentRectClearanceWithin } from './geometry.mjs';
import { maskCoversArrowhead } from './arrowhead.mjs';
import { createSpatialGrid } from './spatial-grid.mjs';

export function fallbackLabelRouteDistance(label) {
  return label.height * 2;
}

// A bounded fallback for an unpinned label whose usual position collides.
// It never routes an edge, moves a node, expands the canvas, or rewrites input.
export function placeAutomaticLabels({
  labels, routes, components, titles, viewBox, placementBottom = viewBox[1], fallbackRing = true, keepFallbackNearRoute = false,
  gridSweep = false, maxOwnRouteDistance = Infinity, protectedEndpoints = new Map(), onlyProtectedEndpoints = false,
  arrowheads = [], clearanceBorders = [], ownershipMargin = 0, repairOwnership = false, searchBand = false,
  coversRouteStroke = () => false, coversRouteStrokeForBand, coversOwnShaft, coversFrame, preferShaftAttachment = false,
  blockedShafts, pureBandChecks = false, preferClearOwnerSide = false,
  preferredPositions, canMove = () => true, allowsPlacement = () => true, requiresPlacement = () => false,
}) {
  const preferRouteMidpoint = Boolean(coversOwnShaft);
  const placed = [...labels];
  const obstacles = [...components, ...titles];
  const segments = routes.flatMap(({ relationIndex, points }) => {
    const normalized = cachedNormalizedRoutePoints(points);
    return normalized.slice(1).map((end, index) => ({ relationIndex, start: normalized[index], end }));
  });
  const segmentsByRelation = new Map();
  for (const segment of segments) {
    let bucket = segmentsByRelation.get(segment.relationIndex);
    if (!bucket) { bucket = []; segmentsByRelation.set(segment.relationIndex, bucket); }
    bucket.push(segment);
  }
  const ownSegmentsFor = relationIndex => segmentsByRelation.get(relationIndex) ?? [];
  const inside = rect => (
    rect.x >= 0 && rect.y >= 0
    && rect.x + rect.width <= viewBox[0] && rect.y + rect.height <= viewBox[1]
  );
  // The mask test asked every segment about every candidate position. Segments
  // go into a uniform grid once, and a candidate only asks the cells it covers.
  const SEGMENT_CELL = 120;
  const segmentGrid = createSpatialGrid(SEGMENT_CELL);
  for (const segment of segments) {
    const [sx, sy] = segment.start;
    const [ex, ey] = segment.end;
    segmentGrid.insert({
      minX: Math.min(sx, ex), maxX: Math.max(sx, ex),
      minY: Math.min(sy, ey), maxY: Math.max(sy, ey),
    }, segment);
  }
  const segmentsNear = (rect, margin) => segmentGrid.query({
    minX: rect.x - margin, maxX: rect.x + rect.width + margin,
    minY: rect.y - margin, maxY: rect.y + rect.height + margin,
  });
  const masksRoute = (rect, candidates = segmentsNear(rect, 4)) => {
    for (let i = 0; i < candidates.length; i += 1) {
      const segment = candidates[i];
      if (segment.relationIndex === rect.relationIndex) continue;
      if (segmentRectClearanceWithin(segment, rect, 4) + 0.0001 < 4) return true;
    }
    return false;
  };
  const overlapsLabel = (rect, index, gap = 0) => {
    for (let i = 0; i < placed.length; i += 1) {
      if (i !== index && rectsOverlap(rect, placed[i], gap)) return true;
    }
    return false;
  };
  const coversEndpoint = rect => {
    const zones = protectedEndpoints.get(rect.relationIndex);
    if (zones) {
      for (let i = 0; i < zones.length; i += 1) {
        if (rectsOverlap(rect, zones[i])) return true;
      }
    }
    for (let i = 0; i < arrowheads.length; i += 1) {
      if (maskCoversArrowhead(rect, arrowheads[i].marker)) return true;
    }
    return false;
  };
  const touchesBorder = (rect, borders = clearanceBorders) => {
    if (coversFrame?.(rect)) return true;
    for (let i = 0; i < borders.length; i += 1) {
      if (segmentRectClearanceWithin(borders[i], rect, 2) < 2 - 0.0001) return true;
    }
    return false;
  };
  const mustKeepOwner = new Set(labels.filter(label => touchesBorder(label) || arrowheads.some(({ relationIndex, marker }) =>
    relationIndex !== label.relationIndex && maskCoversArrowhead(label, marker))).map(label => label.relationIndex));
  function keepsOwner(rect) {
    if (!ownershipMargin && !mustKeepOwner.has(rect.relationIndex)) return true;
    let own = Infinity;
    const ownSegs = ownSegmentsFor(rect.relationIndex);
    for (let i = 0; i < ownSegs.length; i += 1) {
      own = Math.min(own, segmentRectClearanceWithin(ownSegs[i], rect, own));
    }
    const limit = own + ownershipMargin;
    if (!Number.isFinite(limit)) return false;
    const near = segmentsNear(rect, limit);
    for (let i = 0; i < near.length; i += 1) {
      const segment = near[i];
      if (segment.relationIndex === rect.relationIndex) continue;
      const gap = segmentRectClearanceWithin(segment, rect, limit);
      if (!(ownershipMargin ? gap + 0.0001 >= limit : gap > own)) return false;
    }
    return true;
  }
  const distanceToOwner = (rect, ownSegments) => {
    let distance = Infinity;
    for (const segment of ownSegments) {
      distance = Math.min(distance, segmentRectClearanceWithin(segment, rect, distance));
    }
    return distance;
  };
  const closerToOtherRoute = (rect, ownSegments) => {
    const ownGap = distanceToOwner(rect, ownSegments);
    return segmentsNear(rect, ownGap).some(segment => segment.relationIndex !== rect.relationIndex
      && segmentRectClearanceWithin(segment, rect, ownGap) < ownGap);
  };
  const cardDistance = (rect, limit) => {
    let distance = limit;
    for (const component of components) {
      const dx = Math.max(rect.x - component.x - component.width, component.x - rect.x - rect.width, 0);
      const dy = Math.max(rect.y - component.y - component.height, component.y - rect.y - rect.height, 0);
      if (!(dx >= distance || dy >= distance)) distance = Math.min(distance, Math.hypot(dx, dy));
    }
    return distance;
  };
  const cheapBounds = (rect, index) => {
    if (!inside(rect) || rect.y + rect.height > placementBottom) return false;
    for (let i = 0; i < obstacles.length; i += 1) {
      if (rectsOverlap(rect, obstacles[i], 2)) return false;
    }
    return !overlapsLabel(rect, index, 2) && !coversEndpoint(rect);
  };
  const cheap = (rect, index) => cheapBounds(rect, index) && allowsPlacement(rect);
  const deep = (rect, maskCandidates, borderCandidates, strokeCheck = coversRouteStroke) => (
    !masksRoute(rect, maskCandidates) && !strokeCheck(rect) && !touchesBorder(rect, borderCandidates) && keepsOwner(rect)
    && (!Number.isFinite(maxOwnRouteDistance) || ownSegmentsFor(rect.relationIndex).some(segment =>
      segmentRectClearanceWithin(segment, rect, maxOwnRouteDistance) <= maxOwnRouteDistance))
  );
  const clear = (rect, index) => cheap(rect, index) && deep(rect);
  // Wrapped captions keep their editing anchor midway between baselines.
  const ascent = label => Number.isFinite(label.ly) ? label.ly - label.y : 10;
  const rectAt = (label, lx, ly) => ({
    ...label, lx, ly, x: lx - label.width / 2, y: ly - ascent(label),
  });
  // Fixed fractions can miss a narrow free slot. Try the ends of the free
  // intervals beside an orthogonal segment, using obstacle edges rather
  // than a finer sampling grid. The ordinary clearance test still decides
  // whether a candidate is usable; this search never changes geometry.
  const slidingCandidates = (label, index, { start: a, end: b }) => {
    const horizontal = Math.abs(a[1] - b[1]) < 0.0001;
    if (!horizontal && Math.abs(a[0] - b[0]) >= 0.0001) return [];
    const axis = horizontal ? 'x' : 'y';
    const size = horizontal ? 'width' : 'height';
    const across = horizontal ? 'y' : 'x';
    const crossSize = horizontal ? 'height' : 'width';
    const low = Math.min(a[horizontal ? 0 : 1], b[horizontal ? 0 : 1]) + 8;
    const high = Math.max(a[horizontal ? 0 : 1], b[horizontal ? 0 : 1]) - label[size] - 8;
    if (high < low) return [];
    const offsets = horizontal
      ? [a[1] - 20, a[1] + 10, a[1] - 28, a[1] + 18]
      : [a[0] - label.width - 6, a[0] + 6, a[0] - label.width - 14, a[0] + 14];
    return offsets.flatMap(offset => {
      const band = { ...label, [axis]: low, [size]: high - low + label[size], [across]: offset };
      const blockers = [
        ...obstacles.map(rect => ({ rect, gap: 2 })),
        ...placed.filter((_, otherIndex) => otherIndex !== index).map(rect => ({ rect, gap: 2 })),
        ...segmentsNear(band, 4).filter(segment => segment.relationIndex !== label.relationIndex).map(segment => ({
          rect: {
            x: Math.min(segment.start[0], segment.end[0]), y: Math.min(segment.start[1], segment.end[1]),
            width: Math.abs(segment.end[0] - segment.start[0]), height: Math.abs(segment.end[1] - segment.start[1]),
          }, gap: 4,
        })),
      ];
      const positions = [Math.max(low, Math.min(high, label[axis])), low, high];
      for (const { rect, gap } of blockers) {
        if (offset + label[crossSize] + gap <= rect[across]
          || rect[across] + rect[crossSize] + gap <= offset) continue;
        positions.push(rect[axis] - gap - label[size], rect[axis] + rect[size] + gap);
      }
      return [...new Set(positions)].filter(position => position >= low && position <= high)
        .sort((left, right) => Math.abs(left - label[axis]) - Math.abs(right - label[axis]))
        .map(position => {
          const rect = { ...label, [axis]: position, [across]: offset };
          return rectAt(label, rect.x + label.width / 2, rect.y + ascent(label));
        });
    });
  };
  // When the usual slots fail, sweep both sides and the centerline of
  // each owned segment. Clip the band to the canvas and bound the sampling
  // density on very long shafts. Retain the old anchor as a possible slot.
  const stations = (low, high, preferred, maximum) => {
    if (high < low) return [];
    const values = new Set([Math.max(low, Math.min(high, preferred)), high]);
    const step = Math.max(1, (high - low) / maximum);
    for (let at = low; at <= high; at += step) values.add(at);
    return [...values].sort((a, b) => Math.abs(a - preferred) - Math.abs(b - preferred));
  };

  let remainingBandProbes = 100_000;
  function searchOwnedBand(label, index, ownSegments) {
    // Rank only a label that needs repair. The current clear positions
    // are already reserved and do not need another search.
    let anchorX = label.x + label.width / 2;
    let anchorY = label.y + label.height / 2;
    if (preferRouteMidpoint) {
      const lengths = ownSegments.map(({ start, end }) => Math.hypot(end[0] - start[0], end[1] - start[1]));
      let length = lengths.reduce((sum, value) => sum + value, 0) / 2;
      for (const [i, { start, end }] of ownSegments.entries()) {
        if (length <= lengths[i] && lengths[i] > 0) {
          const ratio = length / lengths[i];
          anchorX = start[0] + (end[0] - start[0]) * ratio;
          anchorY = start[1] + (end[1] - start[1]) * ratio;
          break;
        }
        length -= lengths[i];
      }
    }

    const reach = label.height * 3;
    // A feasible slot can extend just past a short segment's endpoint.
    const endReach = preferRouteMidpoint ? reach : 0;
    let best = null;
    let bestDistance = Infinity;
    let bestGap = Infinity;
    let bestCardGap = Infinity;
    // Permit a shaft interruption only if the current label has a hard
    // collision. A candidate that leaves the shaft clear always wins.
    let bestMasksShaft = !coversOwnShaft || needsPlacement(label, index);
    const accept = (rect, segment, rowClear = false, rowMaskSegments, rowBorders, rowCoversStroke) => {
      if (!allowsPlacement(rect)) return false;
      if (!coversOwnShaft) {
        if ((!rowClear && !cheapBounds(rect, index))
          || (pureBandChecks && segmentRectClearanceWithin(segment, rect, reach) > reach)
          || !deep(rect, rowMaskSegments, rowBorders, rowCoversStroke)
          || (!pureBandChecks && segmentRectClearanceWithin(segment, rect, reach) > reach)) return false;
        best = { ...rect };
        return true;
      }
      const dx = rect.x + rect.width / 2 - anchorX;
      const dy = rect.y + rect.height / 2 - anchorY;
      const distance = dx * dx + dy * dy;
      if (!bestMasksShaft && bestCardGap === 0 && bestGap === 0 && distance >= bestDistance) return false;
      const gap = preferShaftAttachment ? distanceToOwner(rect, ownSegments) : 0;
      if (!bestMasksShaft && bestCardGap === 0 && gap > bestGap) return false;
      const cardGap = preferShaftAttachment ? Math.max(0, gap - cardDistance(rect, gap)) : 0;
      const order = cardGap - bestCardGap || gap - bestGap || distance - bestDistance;
      if (!bestMasksShaft && order >= 0) return false;
      if (!rowClear && !cheapBounds(rect, index)) return false;
      const masksShaft = coversOwnShaft(rect);
      if ((masksShaft && !bestMasksShaft) || (masksShaft === bestMasksShaft && order >= 0)
        || (pureBandChecks && segmentRectClearanceWithin(segment, rect, reach) > reach)
        || !deep(rect, rowMaskSegments, rowBorders, rowCoversStroke)
        || (!pureBandChecks && segmentRectClearanceWithin(segment, rect, reach) > reach)) return false;
      best = { ...rect };
      bestDistance = distance;
      bestGap = gap;
      bestCardGap = cardGap;
      bestMasksShaft = masksShaft;
      return false;
    };
    const blockers = [...obstacles, ...placed.filter((_, i) => i !== index)];
    // In side-only placement, crossing a straight part of the drawn
    // shaft always fails the exact stroke test. Use just its centerline
    // here. The full stroke and rounded corners are still checked below.
    const shafts = blockedShafts?.get(label.relationIndex) ?? [];
    const zones = protectedEndpoints.get(label.relationIndex) ?? [];
    const labelAscent = ascent(label);
    const labelHalfWidth = label.width / 2;
    const perSegment = Math.max(1, Math.floor(24_000 / ownSegments.length));
    for (const segment of ownSegments) {
      const { start, end } = segment;
      const horizontal = start[1] === end[1];
      if (!horizontal && start[0] !== end[0]) {
        const [dx, dy] = end.map((value, axis) => value - start[axis]);
        const length = Math.hypot(dx, dy);
        const [ux, uy] = [dx / length, dy / length];
        const halfHeight = label.height / 2;
        const [x, y] = [anchorX - start[0], anchorY - start[1]];
        const normalReach = Math.abs(uy) * labelHalfWidth + Math.abs(ux) * halfHeight + reach;
        const across = stations(-normalReach, normalReach, -uy * x + ux * y,
          Math.max(2, Math.floor(Math.sqrt(perSegment)) - 3));
        const along = stations(-endReach, length + endReach, ux * x + uy * y, Math.max(2, Math.floor(perSegment / across.length) - 3));
        for (const offset of across) for (const position of along) {
          if (!remainingBandProbes) return best;
          remainingBandProbes -= 1;
          const rect = rectAt(label, start[0] + position * ux - offset * uy,
            start[1] + position * uy + offset * ux - halfHeight + labelAscent);
          if (accept(rect, segment)) return best;
        }
        continue;
      }
      const axis = horizontal ? 0 : 1;
      const span = horizontal ? label.width : label.height;
      const thickness = horizontal ? label.height : label.width;
      const extent = [viewBox[0], placementBottom];
      const preferred = preferRouteMidpoint
        ? [anchorX - label.width / 2, anchorY - label.height / 2] : [label.x, label.y];
      const samples = Math.max(2, Math.floor(Math.sqrt(perSegment)) - 3);
      const offsets = stations(Math.max(0, start[1 - axis] - thickness - reach),
        Math.min(extent[1 - axis] - thickness, start[1 - axis] + reach), preferred[1 - axis], samples);
      if (!offsets.length) continue;
      const low = Math.max(0, Math.min(start[axis], end[axis]) - span / 2 - endReach);
      const high = Math.min(extent[axis] - span, Math.max(start[axis], end[axis]) - span / 2 + endReach);
      const run = stations(low, high, preferred[axis], Math.max(2, Math.floor(perSegment / offsets.length) - 3));
      if (!run.length) continue;
      // Round the far edge outward so building the band cannot lose an overlap
      // at the last station. The sample checks use the exact plate dimensions.
      const bandSpan = high - low + span + 2 * Number.EPSILON * (high + span);
      // With an unmasked winner and no attachment penalty, squared
      // distance is the last tie-breaker. The perpendicular component
      // alone can rule out a row. Charge every station even on a miss:
      // subsequent segments and labels share the same probe allowance.
      const sample = { ...label };
      const straight = preferShaftAttachment && ownSegments.length === 1
        && Math.abs(end[axis] - start[axis]) >= 1 && thickness >= 1 && span >= 1;
      const canBreakByDistance = pureBandChecks && preferRouteMidpoint;
      const preferredAlong = preferred[axis];
      const anchorAlong = horizontal ? anchorX : anchorY;
      const anchorAcross = horizontal ? anchorY : anchorX;
      const markers = [];
      const nearZones = [];
      const nearby = [];
      const bandBorders = [];
      for (const offset of offsets) {
        const across = offset + thickness / 2 - anchorAcross;
        const acrossSquared = across * across;
        // On a single straight shaft the perpendicular gap is also a
        // lower bound on the attachment distance. Stay outside the
        // segment intersection tolerance and keep equality for ties.
        const line = start[1 - axis];
        const gap = straight ? Math.max(offset - line, line - (offset + thickness)) : 0;
        if (pureBandChecks && !bestMasksShaft && bestCardGap === 0
            && ((bestGap === 0 && acrossSquared >= bestDistance) || gap > Math.max(1, bestGap))) {
          remainingBandProbes -= Math.min(remainingBandProbes, run.length);
          if (!remainingBandProbes) return best;
          continue;
        }
        const band = horizontal
          ? { x: low, y: offset, width: bandSpan, height: thickness }
          : { x: offset, y: low, width: thickness, height: bandSpan };
        markers.length = 0;
        for (let i = 0; i < arrowheads.length; i += 1) {
          const entry = arrowheads[i];
          if (entry.marker && rectsOverlap(band, entry.marker.bounds)) markers.push(entry.marker);
        }
        nearZones.length = 0;
        for (let i = 0; i < zones.length; i += 1) {
          if (rectsOverlap(band, zones[i])) nearZones.push(zones[i]);
        }
        for (let i = 0; i < shafts.length; i += 1) {
          if (rectsOverlap(band, shafts[i])) nearZones.push(shafts[i]);
        }
        nearby.length = 0;
        for (let i = 0; i < blockers.length; i += 1) {
          if (rectsOverlap(band, blockers[i], 2)) nearby.push(blockers[i]);
        }
        const rawMaskSegments = segmentGrid.query({
          minX: band.x - 4, maxX: band.x + band.width + 4,
          minY: band.y - 4, maxY: band.y + band.height + 4,
        });
        const bandMaskSegments = [];
        for (let i = 0; i < rawMaskSegments.length; i += 1) {
          const other = rawMaskSegments[i];
          if (other.relationIndex !== label.relationIndex
            && segmentRectClearanceWithin(other, band, 4) + 0.0001 < 4) {
            bandMaskSegments.push(other);
          }
        }
        bandBorders.length = 0;
        for (let i = 0; i < clearanceBorders.length; i += 1) {
          if (segmentRectClearanceWithin(clearanceBorders[i], band, 2) < 2 - 0.0001) {
            bandBorders.push(clearanceBorders[i]);
          }
        }
        const bandCoversStroke = coversRouteStrokeForBand
          ? coversRouteStrokeForBand(band, label.relationIndex)
          : coversRouteStroke;
        stationsInRow: for (let r = 0; r < run.length; r += 1) {
          if (!remainingBandProbes) return best;
          const position = run[r];
          if (canBreakByDistance && !bestMasksShaft && bestGap === 0 && bestCardGap === 0) {
            const along = position + span / 2 - anchorAlong;
            if (along * along + acrossSquared >= bestDistance) {
              // run is sorted by |position - preferredAlong|; once a safe lower bound
              // exceeds bestDistance, all remaining stations in this row also lose.
              const safeAlong = Math.max(0, Math.abs(position - preferredAlong) - 1e-9);
              if (safeAlong * safeAlong + acrossSquared >= bestDistance) {
                remainingBandProbes -= Math.min(remainingBandProbes, run.length - r);
                if (!remainingBandProbes) return best;
                break;
              }
              remainingBandProbes -= 1;
              continue;
            }
          }
          remainingBandProbes -= 1;
          sample.x = horizontal ? position : offset;
          sample.y = horizontal ? offset : position;
          if (!inside(sample) || sample.y + sample.height > placementBottom) continue;
          for (let i = 0; i < nearby.length; i += 1) {
            if (rectsOverlap(sample, nearby[i], 2)) continue stationsInRow;
          }
          for (let i = 0; i < nearZones.length; i += 1) {
            if (rectsOverlap(sample, nearZones[i])) continue stationsInRow;
          }
          for (let i = 0; i < markers.length; i += 1) {
            if (maskCoversArrowhead(sample, markers[i])) continue stationsInRow;
          }
          sample.lx = sample.x + labelHalfWidth;
          sample.ly = sample.y + labelAscent;
          if (accept(sample, segment, true, bandMaskSegments, bandBorders, bandCoversStroke)) {
            return rectAt(label, best.lx, best.ly);
          }
        }
      }
    }
    return best;
  }

  // A close parallel of another relationship on one side (a reciprocal
  // pair) makes a label on that side read as the neighbour's: prefer the
  // far side.
  const parallelDistance = (relationIndex, a, b, axis) => {
    const across = 1 - axis;
    const [low, high] = [Math.min(a[axis], b[axis]), Math.max(a[axis], b[axis])];
    let nearest = null;
    for (const other of segments) {
      if (other.relationIndex === relationIndex) continue;
      if (Math.abs(other.start[across] - other.end[across]) > 0.0001) continue;
      const distance = other.start[across] - a[across];
      if (Math.abs(distance) < 0.0001 || Math.abs(distance) > 36) continue;
      const overlap = Math.min(high, Math.max(other.start[axis], other.end[axis]))
        - Math.max(low, Math.min(other.start[axis], other.end[axis]));
      if (overlap <= 0) continue;
      if (nearest === null || Math.abs(distance) < Math.abs(nearest)) nearest = distance;
    }
    return nearest;
  };
  const parallelOnLowSide = (relationIndex, a, b, axis) => {
    const nearest = parallelDistance(relationIndex, a, b, axis);
    return nearest !== null && nearest < 0;
  };

  // Keep labels on the same side of a multi-step vertical spine when one
  // side fits strictly more of its labels without collision.
  const preferRightSpine = new Set();
  if (repairOwnership && !onlyProtectedEndpoints) {
    const verticalEntries = [];
    for (const [index, label] of placed.entries()) {
      const own = ownSegmentsFor(label.relationIndex);
      if (own.length !== 1) continue;
      const { start: a, end: b } = own[0];
      if (Math.abs(a[0] - b[0]) >= 0.0001 || Math.abs(a[1] - b[1]) < label.height + 16) continue;
      if (parallelDistance(label.relationIndex, a, b, 1) !== null) continue;
      verticalEntries.push({ index, label, x: a[0], y: (a[1] + b[1]) / 2 + 3 });
    }
    verticalEntries.sort((left, right) => left.x - right.x);
    const spines = [];
    for (const entry of verticalEntries) {
      const spine = spines.at(-1);
      if (spine && Math.abs(entry.x - spine.x) <= 24) {
        spine.entries.push(entry);
        spine.x = spine.entries.reduce((sum, item) => sum + item.x, 0) / spine.entries.length;
      } else {
        spines.push({ x: entry.x, entries: [entry] });
      }
    }
    const staticClear = rect => (
      allowsPlacement(rect) && inside(rect) && rect.y + rect.height <= placementBottom
      && !obstacles.some(obstacle => rectsOverlap(rect, obstacle, 2))
      && !masksRoute(rect) && !coversRouteStroke(rect)
      && !coversEndpoint(rect) && !touchesBorder(rect) && keepsOwner(rect)
    );
    for (const { entries } of spines) {
      if (entries.length < 2) continue;
      let leftCount = 0;
      let rightCount = 0;
      for (const { label, x, y } of entries) {
        if (staticClear(rectAt(label, x - label.width / 2 - 6, y))) leftCount += 1;
        if (staticClear(rectAt(label, x + label.width / 2 + 6, y))) rightCount += 1;
      }
      if (rightCount > leftCount) {
        for (const { label } of entries) preferRightSpine.add(label.relationIndex);
      }
    }
  }

  // An opted-in grid layout runs parallel lines through shared gaps. Rank
  // every position along all of the label's own segments: beside the line
  // first, then centred on its own line (the plate interrupts only that
  // line), then stepping outward past neighbouring parallels.
  const gridCandidates = (label) => {
    const fractions = [0.5, 0.25, 0.75, 0.375, 0.625, 0.125, 0.875];
    const ranked = [];
    for (const { start: a, end: b } of ownSegmentsFor(label.relationIndex)) {
      if (Math.abs(a[1] - b[1]) < 0.0001 && Math.abs(a[0] - b[0]) >= label.width + 16) {
        const [above, below] = parallelOnLowSide(label.relationIndex, a, b, 0) ? [1, 0] : [0, 1];
        for (const fraction of fractions) {
          const x = a[0] + (b[0] - a[0]) * fraction;
          if (Math.min(Math.abs(x - a[0]), Math.abs(x - b[0])) < label.width / 2 + 6) continue;
          ranked.push([above, x, a[1] - 10], [below, x, a[1] + 20], [2, x, a[1] + 3], [3, x, a[1] - 18], [3, x, a[1] + 28]);
        }
      } else if (Math.abs(a[0] - b[0]) < 0.0001 && Math.abs(a[1] - b[1]) >= label.height + 16) {
        const leftFirst = !parallelOnLowSide(label.relationIndex, a, b, 1) && !preferRightSpine.has(label.relationIndex);
        for (const fraction of fractions) {
          const y = a[1] + (b[1] - a[1]) * fraction;
          if (Math.min(Math.abs(y - a[1]), Math.abs(y - b[1])) < label.height / 2 + 6) continue;
          ranked.push([2, a[0], y + 3]);
          [6, 14, 22, 30, 38, 46, 54].forEach((offset, step) => {
            const tier = step === 0 ? 0 : step === 1 ? 1 : 2 + step;
            const left = [tier + (leftFirst ? 0 : 0.5), a[0] - label.width / 2 - offset, y + 3];
            const right = [tier + (leftFirst ? 0.5 : 0), a[0] + label.width / 2 + offset, y + 3];
            ranked.push(left, right);
          });
        }
      }
    }
    return ranked.map((entry, order) => [...entry, order])
      .sort((left, right) => left[0] - right[0] || left[3] - right[3])
      .map(([, lx, ly]) => [lx, ly]);
  };

  const pinned = label => ['labelAt', 'labelDx', 'labelDy', 'labelSegment']
    .some(key => label.relation[key] !== undefined);
  const needsPlacement = (label, index) => requiresPlacement(label)
    || coversEndpoint(label) || touchesBorder(label) || coversRouteStroke(label)
    || (repairOwnership && !keepsOwner(label)) || (!onlyProtectedEndpoints && (!inside(label)
    || components.some(component => rectsOverlap(label, component, -2))
    || titles.some(title => rectsOverlap(label, title))
    || overlapsLabel(label, index) || masksRoute(label)));
  const placeLabel = (index, rerank) => {
    const label = placed[index];
    // Match actual defect thresholds before searching; a valid placement is
    // not a reason to restyle the diagram. New placements leave extra space.
    // The grid ranking already starts from the preferred position, so it
    // also re-ranks labels whose default spot is merely valid.
    if (!rerank && !needsPlacement(label, index) && !coversOwnShaft?.(label)) {
      if (repairOwnership && !onlyProtectedEndpoints) {
        const own = ownSegmentsFor(label.relationIndex);
        if (own.length === 1) {
          const { start: a, end: b } = own[0];
          if (Math.abs(a[1] - b[1]) < 0.0001 && label.y + label.height <= a[1]
              && parallelOnLowSide(label.relationIndex, a, b, 0)) {
            const outer = rectAt(label, label.lx, a[1] + 16);
            if (clear(outer, index)) placed[index] = outer;
          }
        }
      }
      return;
    }
    for (const point of preferredPositions?.(label) ?? []) {
      const candidate = rectAt(label, ...point);
      if (clear(candidate, index)) {
        placed[index] = candidate;
        return;
      }
    }
    if (preferRouteMidpoint) {
      const replacement = searchOwnedBand(label, index, ownSegmentsFor(label.relationIndex));
      if (replacement) placed[index] = replacement;
      return;
    }
    if (rerank) {
      // Callers measure the plate one pixel higher than rectAt; test with a
      // pixel of slack so the chosen position also passes their clearance.
      for (const [lx, ly] of gridCandidates(label)) {
        const rect = rectAt(label, lx, ly);
        if (clear({ ...rect, x: rect.x - 1, y: rect.y - 1, width: rect.width + 2, height: rect.height + 2 }, index)) {
          placed[index] = rect;
          return;
        }
      }
    }
    const ownSegments = ownSegmentsFor(label.relationIndex);
    for (const segment of ownSegments) {
      const [a, b] = [segment.start, segment.end];
      let candidates = [];
      // These candidates sit beside the line. They need the same 2px node
      // clearance checked by clear(), not 8px reserved at each endpoint.
      // Extra endpoint padding can hide a valid outer slot for a reciprocal
      // pair and make the planner send its other arrow around both nodes.
      if (Math.abs(a[1] - b[1]) < 0.0001 && Math.abs(a[0] - b[0]) >= label.width + 4) {
        const belowFirst = repairOwnership && !onlyProtectedEndpoints && parallelOnLowSide(label.relationIndex, a, b, 0);
        candidates = [0.5, 0.25, 0.75, 0.125, 0.875].flatMap(fraction => {
          const x = a[0] + (b[0] - a[0]) * fraction;
          if (Math.min(Math.abs(x - a[0]), Math.abs(x - b[0])) < 8) return [];
          return belowFirst ? [
            [x, a[1] + 20],
            [x, a[1] - 10],
            [x, a[1] + 28],
            [x, a[1] - 18],
          ] : [
            [x, a[1] - 10],
            [x, a[1] + 20],
            [x, a[1] - 18],
            [x, a[1] + 28],
          ];
        });
      } else if (Math.abs(a[0] - b[0]) < 0.0001 && Math.abs(a[1] - b[1]) >= label.height + 16) {
        const rightFirst = repairOwnership && !onlyProtectedEndpoints
          && (parallelOnLowSide(label.relationIndex, a, b, 1) || preferRightSpine.has(label.relationIndex));
        candidates = [0.5, 0.25, 0.75, 0.125, 0.875].flatMap(fraction => {
          const y = a[1] + (b[1] - a[1]) * fraction;
          if (Math.min(Math.abs(y - a[1]), Math.abs(y - b[1])) < 8) return [];
          return rightFirst ? [
            [a[0] + label.width / 2 + 6, y + 3],
            [a[0] - label.width / 2 - 6, y + 3],
            [a[0] + label.width / 2 + 14, y + 3],
            [a[0] - label.width / 2 - 14, y + 3],
          ] : [
            [a[0] - label.width / 2 - 6, y + 3],
            [a[0] + label.width / 2 + 6, y + 3],
            [a[0] - label.width / 2 - 14, y + 3],
            [a[0] + label.width / 2 + 14, y + 3],
          ];
        });
      }
      if (ownershipMargin) {
        // Try a tighter attachment before placing a mask directly on its
        // shaft. In a narrow corridor these are still held to the neighbor
        // clearance, owner margin and marker checks below.
        if (a[0] === b[0] && Math.abs(a[1] - b[1]) >= label.height + 16) {
          for (const fraction of [0.5, 0.625, 0.375, 0.75, 0.25]) {
            const y = a[1] + (b[1] - a[1]) * fraction + 3;
            candidates.push([a[0] - label.width / 2 - 2, y], [a[0] + label.width / 2 + 2, y]);
          }
        }
        const middle = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 + 3];
        if (Math.hypot(a[0] - b[0], a[1] - b[1]) >= 28) candidates.push(middle);
      }
      let replacement = null;
      let replacementIndex = -1;
      for (let i = 0; i < candidates.length; i += 1) {
        const [lx, ly] = candidates[i];
        const rect = rectAt(label, lx, ly);
        if (clear(rect, index)) {
          replacement = rect;
          replacementIndex = i;
          break;
        }
      }
      if (replacement) {
        // Only break a tie between existing mirror positions on this segment.
        // Horizontal baseline offsets need not be symmetric for a tall plate.
        if (preferClearOwnerSide && closerToOtherRoute(replacement, ownSegments)) {
          for (let i = 0; i < candidates.length; i += 1) {
            if (i === replacementIndex) continue;
            const [lx, ly] = candidates[i];
            const rect = rectAt(label, lx, ly);
            const isOpposite = a[0] === b[0]
              ? rect.ly === replacement.ly && Math.abs(rect.lx + replacement.lx - 2 * a[0]) < 0.0001
              : rect.lx === replacement.lx && Math.abs(rect.y + replacement.y + rect.height - 2 * a[1]) < 0.0001;
            if (isOpposite && clear(rect, index) && !closerToOtherRoute(rect, ownSegments)) {
              replacement = rect;
              break;
            }
          }
        }
        placed[index] = replacement;
        break;
      }
    }
    if (placed[index] !== label) return;
    for (let i = 0; i < ownSegments.length; i += 1) {
      const sliding = slidingCandidates(label, index, ownSegments[i]);
      for (let j = 0; j < sliding.length; j += 1) {
        if (clear(sliding[j], index)) {
          placed[index] = sliding[j];
          return;
        }
      }
    }
    if (searchBand) {
      const fromBand = searchOwnedBand(label, index, ownSegments);
      if (fromBand) {
        placed[index] = fromBand;
        return;
      }
    }
    if (!fallbackRing) return;

    // Dense but valid topologies can leave every point directly beside the
    // relationship occupied by another route. Search a small deterministic
    // ring around the current anchor and the relationship's segment centres.
    // A collision-free island above a node is not a readable edge label.
    // Architecture opts into keeping the mask within two label heights of
    // its own route; shared callers retain their existing policy. If no nearby
    // slot fits, retain the collision so validation can request more space.
    const baseAnchors = [
      [label.lx, label.ly],
      ...ownSegments.map(segment => [
        (segment.start[0] + segment.end[0]) / 2,
        (segment.start[1] + segment.end[1]) / 2,
      ]),
    ];
    const horizontalStep = label.width / 2 + 12;
    const ringOffsets = [
      [0, -28], [0, 38],
      [-horizontalStep, -28], [horizontalStep, -28],
      [-horizontalStep, 38], [horizontalStep, 38],
      [-(label.width + 20), -52], [label.width + 20, -52],
      [-(label.width + 20), 62], [label.width + 20, 62],
      [-(label.width + 20), -76], [label.width + 20, -76],
      [-(label.width + 20), 86], [label.width + 20, 86],
    ];
    const fallbackDistance = fallbackLabelRouteDistance(label);
    for (let i = 0; i < baseAnchors.length; i += 1) {
      const [baseX, baseY] = baseAnchors[i];
      for (let j = 0; j < ringOffsets.length; j += 1) {
        const [dx, dy] = ringOffsets[j];
        const rect = rectAt(label, baseX + dx, baseY + dy);
        if (!clear(rect, index)) continue;
        if (!keepFallbackNearRoute || ownSegments.some(segment => (
          segmentRectClearanceWithin(segment, rect, fallbackDistance) <= fallbackDistance
        ))) {
          placed[index] = rect;
          return;
        }
      }
    }
  };
  const misses = pureBandChecks && preferRouteMidpoint ? new Map() : null;
  let pending = placed.flatMap((label, index) => !pinned(label) && canMove(label) ? [index] : []);
  // A later label can vacate the only slot available to an earlier one.
  // Retry only unresolved labels after a move; accepted placements clear all
  // current labels and fixed geometry, so each success retires one label.
  // A stalled pass ends the search, with at most one pass per input label.
  for (let pass = 0; pass < labels.length && pending.length; pass++) {
    let moved = false;
    for (const index of pending) {
      const before = placed[index];
      // A failed midpoint search is deterministic until another label
      // moves. A shorter remaining budget can only visit a prefix of the
      // same failed probes. Debit that prefix on every retry.
      const miss = misses?.get(index);
      if (miss) {
        remainingBandProbes -= Math.min(remainingBandProbes, miss);
        continue;
      }
      const available = remainingBandProbes;
      placeLabel(index, gridSweep && pass === 0);
      if (placed[index] !== before) {
        misses?.clear();
        moved = true;
      } else if (misses && available > remainingBandProbes) {
        misses.set(index, available - remainingBandProbes);
      }
    }
    if (!moved) break;
    pending = pending.filter(index => needsPlacement(placed[index], index) || coversOwnShaft?.(placed[index]));
  }
  return placed;
}

// The rect a single unpinned label would occupy given only its own route and
// the nodes: what the planner reserves before the remaining routes are laid.
// Only a placement beside the route itself is worth reserving; a label that
// would already need the fallback ring is left to the final placement pass.
export function reservedLabelRect({
  label, points, routes = [], labels = [], components, viewBox = [Infinity, Infinity], placementBottom = Infinity,
}) {
  const [rect] = placeAutomaticLabels({
    labels: [{ ...label, relationIndex: -1 }, ...labels.map(other => ({ ...other, relationIndex: -2 }))],
    routes: [{ relationIndex: -1, points }, ...routes],
    components,
    titles: [],
    viewBox,
    placementBottom,
    fallbackRing: false,
  });
  return components.some(component => rectsOverlap(rect, component, -2)) ? null : rect;
}
