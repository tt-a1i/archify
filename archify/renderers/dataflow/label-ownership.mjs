import { maskCoversArrowhead } from '../shared/arrowhead.mjs';
import { changeEdgeLabelExtraWidth } from '../shared/change-marks.mjs';
import { connectorPathSegments, CONNECTOR_CORNER_CLAMP, CONNECTOR_CORNER_RADIUS } from '../shared/connector-style.mjs';
import { rectsOverlap, polylineSegments, segmentRectClearanceWithin } from '../shared/geometry.mjs';
import { drawnPathRectClearance } from '../shared/route-crossings.mjs';
import { prepareRouteInk } from '../shared/route-proposal-clearance.mjs';
import { conservativeHeaderTextWidth, fitCardText } from '../shared/text-fit.mjs';
import { diagramAreaTop, hasLabelGutters, layout } from './dataflow-layout.mjs';
import { hasPinnedFlowGeometry } from './joint-label-routing.mjs';
import { flowLabelSize, flowLabelSplits, flowMaskMinimum } from './label-capacity.mjs';

// Match the 8px font floor and two 3.5px insets used by renderFlowLabel.
const minimumWidth = text => Math.max(34, Math.ceil(conservativeHeaderTextWidth(text, 8, { bold: true }) + 7));
const movable = (flow, route) => route.rect && !route.rect.lines
  && !flow.classification && !changeEdgeLabelExtraWidth(flow) && !hasPinnedFlowGeometry(flow);

function* placements(label, [[x, y], [endX, endY]], part = 'straight') {
  const terminal = part === 'end';
  const horizontal = y === endY;
  if (!horizontal && (terminal || x !== endX)) return;
  const cx = (x + endX) / 2, cy = (y + endY) / 2;
  const { width, height } = label;
  function place(lx, center, gap, shape = label) {
    const top = center - shape.height / 2;
    return { gap, rect: { ...label, ...shape, lx, ly: top + 11, x: lx - shape.width / 2, y: top } };
  }
  if (part === 'bridge') {
    // A crossing in the middle leaves space on either side of it.
    // Keep the label off both bends, even on a reversed connection.
    const inset = CONNECTOR_CORNER_RADIUS + 3 + width / 2;
    if (Math.abs(endX - x) >= 2 * inset) {
      for (const lx of [Math.min(x, endX) + inset, Math.max(x, endX) - inset]) {
        for (const side of [-1, 1]) yield place(lx, cy + side * (height / 2 + 5), 5);
      }
    }
    return;
  }
  if (!horizontal) {
    for (const side of [-1, 1]) yield place(cx + side * (width / 2 + 6), cy, 6);
    // A nearby turn can occupy the midpoint. Slide the plate towards
    // its own shaft at the existing height before trimming spare width.
    const center = label.y + height / 2;
    const side = Math.sign(label.lx - cx);
    if (side && center >= Math.min(y, endY) && center <= Math.max(y, endY)) {
      if (center !== cy) yield place(cx + side * (width / 2 + 6), center, 6);
      const span = Math.max(minimumWidth(label.label), width - 4);
      if (span < width) yield place(cx + side * (span / 2 + 5), center, 5, { width: span, height });
    }
  } else {
    const gap = terminal ? 5 : 6;
    const span = terminal ? Math.min(width, Math.abs(endX - x) - 8) : width;
    if (!terminal || span >= minimumWidth(label.label)) {
      for (const side of [-1, 1]) yield place(cx, cy + side * (height / 2 + gap), gap, { width: span, height });
      // Leave room for a wide chevron on short, emphasized arrows.
      if (!terminal) for (const side of [-1, 1]) yield place(cx, cy + side * (height / 2 + 9), 9);
    }
  }

  // A single-line plate can interrupt the shaft. Keep the departure dot,
  // a visible stretch of line and the entire chevron approach at the ends.
  const departure = 10, approach = CONNECTOR_CORNER_CLAMP.approach;
  const offset = (approach - departure) / 2;
  if (!horizontal) {
    if (Math.abs(endY - y) >= height + departure + approach) yield place(cx, cy - offset * Math.sign(endY - y), 0);
    return;
  }
  const available = Math.min(width, Math.abs(endX - x) - departure - approach);
  if (!terminal && available >= minimumWidth(label.label)) {
    yield place(cx - offset * Math.sign(endX - x), cy, 0, { width: available, height });
  }

  // A crossing in the middle can leave a pocket on either side. Keep both
  // words and the crossing legible, even when the line is read in reverse.
  // At an elbow the free end of the plate can extend past the turn.
  // Use the same mono/proportional estimate as card text. Check the
  // whole mask against the rounded path before accepting either side.
  const lineWidth = terminal
    ? line => Math.max(34, Math.ceil(fitCardText(line, Infinity, 8, 8).advance + 7))
    : minimumWidth;
  const shapes = flowLabelSplits(label.label, label.reflow)
    .filter(lines => lines.every(line => line.trim().length > 1) && !/^[、，,.:;。：；！？)）]/u.test(lines[1].trimStart()))
    .map(lines => {
      const { height } = flowLabelSize(label.relation, lines, label.reflow);
      return { lines, width: Math.max(flowMaskMinimum(height, true, label.reflow), ...lines.map(lineWidth)), height };
    })
    .filter(shape => shape.width < width && shape.width + (terminal ? 0 : 8) <= Math.abs(endX - x))
    .sort((a, b) => a.width - b.width);
  for (const shape of shapes.slice(0, 2)) {
    // Try the space between frames before borrowing a card's inset
    // for a wrapped caption beside a crossing.
    const margin = layout.cardInset + layout.labelInset;
    const fits = !terminal && hasLabelGutters() && shape.width + 2 * margin <= Math.abs(endX - x);
    for (const pad of fits ? [margin, 4] : [4]) {
      const inset = pad + shape.width / 2;
      for (const side of [-1, 1]) for (const lx of [Math.min(x, endX) + inset, Math.max(x, endX) - inset]) {
        yield place(lx, cy + side * (shape.height / 2 + 4), 4, shape);
      }
    }
  }
}

function* ownerPlacements({ rect, points }, bridge) {
  if (points.length === 2) yield* placements(rect, points);
  else if (points.length === 4 && points[1][0] === points[2][0]) {
    // On a crowded vertical track, use a free horizontal end. A caption
    // beside a bend must leave the whole rounded turn visible.
    yield* placements(rect, points.slice(0, 2), 'end');
    yield* placements(rect, points.slice(2), 'end');
  } else if (bridge && points.length === 4 && points[1][1] === points[2][1]) {
    yield* placements(rect, points.slice(1, 3), 'bridge');
  }
}

// Run only on the chosen routes. Moving labels during row/port selection
// changes which paths win, sometimes introducing coincident turns.
export function placeDetachedLabels(detached, routes, nodes, labels, viewBox, channels) {
  const placed = [...labels];
  let paths;
  for (const flow of detached) {
    const owner = routes.get(flow);
    if (!movable(flow, owner)) continue;
    const index = placed.indexOf(owner.rect);
    for (const { rect, gap } of ownerPlacements(owner, channels?.has(flow))) {
      if (rect.x < 0 || rect.y < diagramAreaTop || rect.x + rect.width > viewBox[0]
        || rect.y + rect.height > viewBox[1] - layout.stageBottomPad
        || nodes.some(node => rectsOverlap(node, rect, 4))
        || placed.some((other, i) => i !== index && rectsOverlap(other, rect, 4))) continue;
      paths ??= [...routes.values()].map(route => ({
        route, raw: polylineSegments(route.points),
        ...prepareRouteInk(connectorPathSegments(route.points), route.stroke, route.markerScale),
      }));
      const padded = { x: rect.x - 1, y: rect.y - 1, width: rect.width + 2, height: rect.height + 2 };
      const blocked = paths.some(({ route, marker, stroke, path, raw }) => {
        if (maskCoversArrowhead(padded, marker)) return true;
        if (route === owner && owner.points.length === 2) return false;
        const clearance = route === owner ? 4 : Math.max(gap + 2, 4 + stroke / 2);
        return drawnPathRectClearance(path, rect, clearance) < clearance
          || raw.some(segment => segmentRectClearanceWithin(segment, rect, clearance) < clearance);
      });
      if (blocked) continue;
      placed[index] = rect;
      break;
    }
  }
  return placed;
}

// If the middle of a two-turn route splits the usable space in half, slide
// that segment along its existing legs. Submit the label and the shift as
// one bypass so the ordinary path, pin, ink and crossing checks still run.
export function* captionBypasses(detached, routes) {
  const stub = CONNECTOR_CORNER_RADIUS + CONNECTOR_CORNER_CLAMP.approach;
  for (const flow of detached) {
    const route = routes.get(flow);
    if (route.points.length !== 2 || !movable(flow, route)) continue;
    const [[x, y], [endX, endY]] = route.points;
    if (y !== endY) continue;
    const left = Math.min(x, endX), right = Math.max(x, endX);
    let captions;
    for (const [peer, { points, sides, stroke }] of routes) {
      if (points.length !== 4 || hasPinnedFlowGeometry(peer)) continue;
      const [start, [rail, a], [other, b], end] = points;
      if (rail !== other || rail <= left || rail >= right || (a - y) * (b - y) >= 0
        || (rail - start[0]) * (rail - end[0]) >= 0) continue;
      captions ??= [...placements(route.rect, route.points)].filter(({ rect }) => rect.lines);
      const margin = Math.max(6, Math.ceil(4 + stroke / 2));
      for (const { rect } of captions) {
        const moveRight = rect.lx < (left + right) / 2;
        const next = moveRight ? rect.x + rect.width + margin : rect.x - margin;
        if ((moveRight ? next <= rail : next >= rail) || Math.abs(next - rail) > 2 * CONNECTOR_CORNER_RADIUS) continue;
        // Leave a full corner at either end and the straight arrow approach.
        if (next < Math.min(start[0], end[0]) + stub || next > Math.max(start[0], end[0]) - stub) continue;
        yield { flow: peer, sides, points: [start, [next, a], [next, b], end], caption: rect };
      }
    }
  }
}
