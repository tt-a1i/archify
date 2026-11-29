import { arrowheadForPath, maskCoversArrowhead } from './arrowhead.mjs';
import { frameBorderSegments } from './geometry.mjs';
import { drawnPathRectClearance, prepareCrossingPath } from './route-crossings.mjs';

const EPSILON = 1e-6;

export function paintedRouteStrokeWidth(edge, width, { removedOverridesEmphasis = false } = {}) {
  // The Viewer template's emphasis rule follows the change rules at equal
  // specificity. Class has a more specific rule for removed relationships.
  if (edge.emphasis === true && !(removedOverridesEmphasis && edge.change === 'removed')) return 2.4;
  switch (edge.change) {
    case 'added':
    case 'modified': return 1.75;
    case 'removed': return 1.6;
    default: return width;
  }
}

export function prepareRouteInk(segments, stroke, markerStroke = stroke) {
  return {
    segments, stroke, markerStroke,
    path: prepareCrossingPath(segments),
    marker: arrowheadForPath(segments, markerStroke),
  };
}

export function routeInkStaysClear({
  ink, segments: rawSegments, stroke: rawStroke, markerStroke: rawMarkerStroke = rawStroke,
  from, to, nodes, frames, labels, viewBox, requireMarkerStub = true,
}) {
  const { segments, stroke, markerStroke } = ink ?? {
    segments: rawSegments, stroke: rawStroke, markerStroke: rawMarkerStroke,
  };
  if (!segments.length) return false;
  const [first] = segments;
  const last = segments.at(-1);
  const marker = ink ? ink.marker : arrowheadForPath(segments, markerStroke);
  if (!marker || last.control
    || (requireMarkerStub && Math.hypot(last.end[0] - last.start[0], last.end[1] - last.start[1]) + EPSILON < 9 * markerStroke)) return false;

  const path = ink ? ink.path : prepareCrossingPath(segments);
  const halfWidth = stroke / 2;
  if (viewBox) {
    const [left, top, right, bottom] = path.bounds;
    const [width, height] = viewBox;
    if (left < halfWidth || top < halfWidth || right > width - halfWidth || bottom > height - halfWidth
        || marker.bounds.x < 0 || marker.bounds.y < 0 || marker.bounds.x + marker.bounds.width > width
        || marker.bounds.y + marker.bounds.height > height) return false;
  }
  const clear = (drawn, rect, clearance) => drawnPathRectClearance(drawn, rect, clearance) + EPSILON >= clearance;
  for (const node of nodes) {
    const ownSegment = node.id === from ? first : node.id === to ? last : null;
    const drawn = ownSegment ? prepareCrossingPath(segments.filter(segment => segment !== ownSegment)) : path;
    // The generated endpoint is on its own border. Other ink must stay
    // outside card outlines, including the arrowhead's stroke-scaled base.
    if (drawn.segments.length && !clear(drawn, node, halfWidth + 0.75 + 2)) return false;
    if (node.id !== to && maskCoversArrowhead(node, marker)) return false;
  }

  const margin = halfWidth + 0.5;
  const coversBorder = rect => maskCoversArrowhead({ x: rect.x - 0.5, y: rect.y - 0.5,
    width: rect.width + 1, height: rect.height + 1 }, marker);
  for (const frame of frames) {
    // Reserve the rounded corners. Allow clean perpendicular crossings only
    // through the straight part of a border.
    const radius = Math.min(frame.radius ?? 0, frame.width / 2, frame.height / 2);
    if (radius > 0) {
      for (const x of [frame.x, frame.x + frame.width - radius]) {
        for (const y of [frame.y, frame.y + frame.height - radius]) {
          const corner = { x, y, width: radius, height: radius };
          if (coversBorder(corner) || !clear(path, corner, margin)) return false;
        }
      }
    }
    for (const { start, end } of frameBorderSegments(frame)) {
      const rect = { x: Math.min(start[0], end[0]), y: Math.min(start[1], end[1]),
        width: Math.abs(end[0] - start[0]), height: Math.abs(end[1] - start[1]) };
      if (coversBorder(rect)) return false;
      const horizontal = rect.height === 0;
      const axis = horizontal ? 0 : 1;
      const across = horizontal ? rect.y : rect.x;
      for (const segment of path.segments) {
        const [a, b] = [segment.start[1 - axis], segment.end[1 - axis]];
        const coordinate = segment.start[axis];
        if (!segment.control && coordinate === segment.end[axis] && Math.min(a, b) < across && across < Math.max(a, b)
            && coordinate >= Math.min(start[axis], end[axis]) + margin
            && coordinate <= Math.max(start[axis], end[axis]) - margin) continue;
        if (!clear({ segments: [segment], bounds: segment.box }, rect, margin)) return false;
      }
    }
  }

  return labels.every(({ rect, belongsToRoute, mayInterrupt }) => {
    if (maskCoversArrowhead(rect, marker)) return false;
    if (belongsToRoute && mayInterrupt) return true;
    return clear(path, rect, halfWidth + (belongsToRoute ? 0 : 4));
  });
}
