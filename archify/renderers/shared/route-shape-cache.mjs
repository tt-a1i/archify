import { normalizeRoutePoints, roundedPathSegments } from './geometry.mjs';
import { prepareCrossingPath } from './route-crossings.mjs';

// Route points are immutable once installed in a router or scene.
const normalizedPoints = new WeakMap();
const roundedSegments = new WeakMap();
const crossingPaths = new WeakMap();
const polylineBounds = new WeakMap();

export function cachedNormalizedRoutePoints(points) {
  let normalized = normalizedPoints.get(points);
  if (!normalized) normalizedPoints.set(points, normalized = normalizeRoutePoints(points));
  return normalized;
}

export function cachedRoundedPathSegments(points) {
  let segments = roundedSegments.get(points);
  if (!segments) roundedSegments.set(points, segments = roundedPathSegments(points, 8));
  return segments;
}

export function cachedCrossingPath(points) {
  let path = crossingPaths.get(points);
  if (!path) crossingPaths.set(points, path = prepareCrossingPath(cachedRoundedPathSegments(points)));
  return path;
}

export function cachedPolylinesBounds(points) {
  let bounds = polylineBounds.get(points);
  if (bounds !== undefined) return bounds;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const [x, y] of points) {
    if (!(Number.isFinite(x) && Number.isFinite(y))) {
      polylineBounds.set(points, bounds = null);
      return bounds;
    }
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  polylineBounds.set(points, bounds = { minX, maxX, minY, maxY });
  return bounds;
}
