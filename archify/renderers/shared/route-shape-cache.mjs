import { normalizeRoutePoints, roundedPathSegments } from './geometry.mjs';
import { prepareCrossingPath } from './route-crossings.mjs';

// Cache derived geometry per points array, validating the current coordinates
// so callers that mutate coordinates in place never observe stale shapes.
const entries = new WeakMap();

function snapshotCoords(points) {
  const coords = new Float64Array(points.length * 2);
  for (let i = 0; i < points.length; i++) {
    coords[i * 2] = points[i][0];
    coords[i * 2 + 1] = points[i][1];
  }
  return coords;
}

function coordsMatch(points, coords) {
  if (points.length * 2 !== coords.length) return false;
  for (let i = 0; i < points.length; i++) {
    const x = points[i][0];
    const y = points[i][1];
    const cx = coords[i * 2];
    const cy = coords[i * 2 + 1];
    if ((x !== cx && !(Number.isNaN(x) && Number.isNaN(cx))) ||
        (y !== cy && !(Number.isNaN(y) && Number.isNaN(cy)))) {
      return false;
    }
  }
  return true;
}

function entryFor(points) {
  let entry = entries.get(points);
  if (!entry || !coordsMatch(points, entry.coords)) {
    entry = { coords: snapshotCoords(points), normalized: undefined, rounded: undefined, crossing: undefined, bounds: undefined };
    entries.set(points, entry);
  }
  return entry;
}

export function cachedNormalizedRoutePoints(points) {
  const entry = entryFor(points);
  if (entry.normalized === undefined) entry.normalized = normalizeRoutePoints(points);
  return entry.normalized;
}

export function cachedRoundedPathSegments(points) {
  const entry = entryFor(points);
  if (entry.rounded === undefined) entry.rounded = roundedPathSegments(points, 8);
  return entry.rounded;
}

export function cachedCrossingPath(points) {
  const entry = entryFor(points);
  if (entry.crossing === undefined) {
    if (entry.rounded === undefined) entry.rounded = roundedPathSegments(points, 8);
    entry.crossing = prepareCrossingPath(entry.rounded);
  }
  return entry.crossing;
}

export function cachedPolylinesBounds(points) {
  const entry = entryFor(points);
  if (entry.bounds !== undefined) return entry.bounds;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const [x, y] of points) {
    if (!(Number.isFinite(x) && Number.isFinite(y))) {
      entry.bounds = null;
      return null;
    }
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  entry.bounds = { minX, maxX, minY, maxY };
  return entry.bounds;
}
