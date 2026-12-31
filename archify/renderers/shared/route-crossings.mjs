import { segmentRectClearanceWithin } from './geometry.mjs';

// Test visible path commands, including the quadratic arcs used for corner
// rounding. A junction between commands is interior to the path.
const EPSILON = 1e-9;
const ROUND_OFF = 16 * Number.EPSILON;
const subtract = ([x, y], [a, b]) => [x - a, y - b];
const cross = ([x, y], [a, b]) => x * b - y * a;
const interpolate = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
const inUnit = t => t >= -EPSILON && t <= 1 + EPSILON;
const coincides = (a, b) => Math.abs(a[0] - b[0]) <= EPSILON && Math.abs(a[1] - b[1]) <= EPSILON;

function box({ start, control, end }) {
  const mid = control || start;
  return [Math.min(start[0], mid[0], end[0]), Math.min(start[1], mid[1], end[1]),
    Math.max(start[0], mid[0], end[0]), Math.max(start[1], mid[1], end[1])];
}

function overlaps(a, b) {
  return a[0] <= b[2] + EPSILON && b[0] <= a[2] + EPSILON
    && a[1] <= b[3] + EPSILON && b[1] <= a[3] + EPSILON;
}

export function prepareCrossingPath(commands) {
  const segments = commands.flatMap(command => {
    const { start, end, control } = command;
    const chord = subtract(end, start);
    const direction = control && subtract(control, start);
    const length = Math.hypot(...chord);
    if (!direction) return length ? [command] : [];
    if (!length && coincides(start, control)) return [];
    if (length && Math.abs(cross(chord, direction)) > ROUND_OFF * length * Math.hypot(...direction)) return [command];

    // A straight quadratic with a monotone trace has the same centerline
    // as a line, including when it came from an explicit via.
    const axis = Math.abs(chord[0]) >= Math.abs(chord[1]) ? 0 : 1;
    const fraction = length ? direction[axis] / chord[axis] : Infinity;
    if (fraction >= 0 && fraction <= 1) {
      return [{ ...command, control: undefined }];
    }
    const turn = length ? fraction / (2 * fraction - 1) : 0.5;
    const middle = pointAt(command, turn);
    return [{ ...command, end: middle, control: undefined }, { ...command, start: middle, control: undefined }];
  }).map(command => ({ ...command, box: box(command) }));
  const bounds = [Infinity, Infinity, -Infinity, -Infinity];
  for (const { box: [l, t, r, b] } of segments) {
    bounds[0] = Math.min(bounds[0], l);
    bounds[1] = Math.min(bounds[1], t);
    bounds[2] = Math.max(bounds[2], r);
    bounds[3] = Math.max(bounds[3], b);
  }
  return { segments, bounds };
}

function lineRoots(a, b) {
  const u = subtract(a.end, a.start);
  const v = subtract(b.end, b.start);
  const den = cross(u, v);
  if (Math.abs(den) <= ROUND_OFF * Math.hypot(...u) * Math.hypot(...v)) return [];
  const delta = subtract(b.start, a.start);
  const t = cross(delta, v) / den;
  const s = cross(delta, u) / den;
  return inUnit(t) && inUnit(s) ? [[t, s]] : [];
}

function pointAt(segment, t) {
  if (!segment.control) return interpolate(segment.start, segment.end, t);
  return interpolate(interpolate(segment.start, segment.control, t), interpolate(segment.control, segment.end, t), t);
}

function quadraticRoots(a, b, c, includeTouches = true) {
  const norm = Math.abs(a) + Math.abs(b) + Math.abs(c);
  if (!norm) return [];
  const c0 = a / norm;
  const c1 = b / norm;
  const c2 = c / norm;
  if (Math.abs(c2) <= ROUND_OFF) {
    if (Math.abs(c1) <= ROUND_OFF) return [];
    const root = -c0 / c1;
    return inUnit(root) ? [[Math.max(0, Math.min(1, root)), true]] : [];
  }
  const disc = c1 * c1 - 4 * c2 * c0;
  if (disc < -ROUND_OFF) return [];
  if (disc <= ROUND_OFF) {
    const root = -c1 / (2 * c2);
    if (!inUnit(root)) return [];
    const clamped = Math.max(0, Math.min(1, root));
    if (includeTouches || clamped === 0 || clamped === 1) return [[clamped, false]];
    return [];
  }
  const sqrtDisc = Math.sqrt(disc);
  const q = -0.5 * (c1 + (c1 < 0 ? -sqrtDisc : sqrtDisc));
  const r1 = q / c2;
  const r2 = q !== 0 ? c0 / q : 0;
  const roots = [];
  const first = r1 <= r2 ? r1 : r2;
  const second = r1 <= r2 ? r2 : r1;
  if (inUnit(first)) roots.push([Math.max(0, Math.min(1, first)), true]);
  if (inUnit(second) && Math.abs(second - first) > ROUND_OFF) {
    roots.push([Math.max(0, Math.min(1, second)), true]);
  }
  return roots;
}

function pushQuadraticCuts(cuts, a, b, c) {
  const norm = Math.abs(a) + Math.abs(b) + Math.abs(c);
  if (!norm) return;
  const c0 = a / norm;
  const c1 = b / norm;
  const c2 = c / norm;
  if (Math.abs(c2) <= ROUND_OFF) {
    if (Math.abs(c1) <= ROUND_OFF) return;
    const root = -c0 / c1;
    if (root > 0 && root < 1) cuts.push(root);
    return;
  }
  const disc = c1 * c1 - 4 * c2 * c0;
  if (disc < -ROUND_OFF) return;
  if (disc <= ROUND_OFF) {
    const root = -c1 / (2 * c2);
    if (root > 0 && root < 1) cuts.push(root);
    return;
  }
  const sqrtDisc = Math.sqrt(disc);
  const q = -0.5 * (c1 + (c1 < 0 ? -sqrtDisc : sqrtDisc));
  const r1 = q / c2;
  const r2 = q !== 0 ? c0 / q : 0;
  if (r1 > 0 && r1 < 1) cuts.push(r1);
  if (r2 > 0 && r2 < 1 && Math.abs(r2 - r1) > ROUND_OFF) cuts.push(r2);
}

// Isolate real roots by partitioning at the derivative's extrema.
// A degree-four polynomial has only a constant number of monotone intervals.
// Endpoint roots still need the incoming and outgoing path directions below.
function polynomialRoots(coefficients, consume, includeTouches = true) {
  if (!consume && coefficients.length === 3) {
    return quadraticRoots(coefficients[0], coefficients[1], coefficients[2], includeTouches);
  }
  const norm = coefficients.reduce((sum, value) => sum + Math.abs(value), 0);
  if (!norm) return [];
  const terms = coefficients.map(value => value / norm);
  while (terms.length && Math.abs(terms.at(-1)) <= ROUND_OFF) terms.pop();
  if (terms.length < 2) return [];
  if (consume && !consume()) return [];
  if (terms.length === 2) {
    const root = -terms[0] / terms[1];
    return inUnit(root) ? [[Math.max(0, Math.min(1, root)), true]] : [];
  }
  if (!consume && terms.length === 3) {
    return quadraticRoots(terms[0], terms[1], terms[2], includeTouches);
  }

  const derivative = terms.slice(1).map((value, index) => value * (index + 1));
  const derivativeRoots = polynomialRoots(derivative, consume, false);
  const cuts = [0];
  for (const [t] of derivativeRoots) if (t > 0 && t < 1) cuts.push(t);
  cuts.push(1);
  const evaluate = t => {
    let value = 0;
    for (let index = terms.length - 1; index >= 0; index--) value = value * t + terms[index];
    return value;
  };
  const signs = cuts.map(t => {
    const value = evaluate(t);
    return Math.abs(value) <= ROUND_OFF ? 0 : Math.sign(value);
  });
  const roots = [];
  for (let i = 0; i < cuts.length; i++) {
    if (consume && !consume()) return roots;
    const changesSide = signs[i - 1] * signs[i + 1] < 0;
    if (!signs[i] && (includeTouches || changesSide || i === 0 || i === cuts.length - 1)) {
      roots.push([cuts[i], changesSide]);
    }
    if (signs[i] * signs[i + 1] !== -1) continue;
    let low = cuts[i];
    let high = cuts[i + 1];
    for (let step = 0; step < 52 && high - low > 8 * Number.EPSILON; step++) {
      if (consume && !consume()) return roots;
      const mid = (low + high) / 2;
      const value = evaluate(mid);
      if (!value) { low = high = mid; break; }
      if (Math.sign(value) === signs[i]) low = mid;
      else high = mid;
    }
    roots.push([(low + high) / 2, true]);
  }
  return roots;
}

function curveTerms({ start, control, end }) {
  const first = subtract(control, start);
  const last = subtract(end, control);
  return [first.map(value => 2 * value), subtract(last, first)];
}

export function countRoundedRectCrossings({ segments, bounds }, { x, y, width, height, radius = 0 }) {
  const rect = [x, y, x + width, y + height];
  if (width <= 0 || height <= 0 || !overlaps(bounds, rect)) return 0;
  // SVG copies rx to the missing ry, then clamps each to its own axis.
  const rx = Math.min(radius, width / 2), ry = Math.min(radius, height / 2);
  const left = x + rx, right = rect[2] - rx, top = y + ry, bottom = rect[3] - ry;
  const corners = rx > 0 && ry > 0 ? [
    [left, top, [x, y, left, top]], [right, top, [right, y, rect[2], top]],
    [left, bottom, [x, bottom, left, rect[3]]], [right, bottom, [right, bottom, rect[2], rect[3]]],
  ] : [];
  const sideAt = ([px, py]) => {
    const edge = Math.min(px - x, py - y, rect[2] - px, rect[3] - py);
    if (edge < -EPSILON) return -1;
    // Use the flat-edge distance between the corners.
    if (corners.length && (px < left || px > right) && (py < top || py > bottom)) {
      const dx = Math.max(left - px, px - right) / rx;
      const dy = Math.max(top - py, py - bottom) / ry;
      const distance = dx * dx + dy * dy;
      if (distance > 1 + ROUND_OFF) return -1;
      if (distance >= 1 - ROUND_OFF) return 0;
    }
    return edge > EPSILON ? 1 : 0;
  };
  let count = 0;
  let previous;
  for (const segment of segments) {
    const cuts = [0, 1];
    if (overlaps(segment.box, rect)) {
      const [linear, quadratic] = segment.control ? curveTerms(segment)
        : [subtract(segment.end, segment.start), [0, 0]];
      const addRoots = terms => {
        for (const [t] of polynomialRoots(terms)) cuts.push(t);
      };
      for (const [index, edge] of rect.entries()) {
        const axis = index % 2;
        addRoots([segment.start[axis] - edge, linear[axis], quadratic[axis]]);
      }
      for (const [cx, cy, quadrant] of corners) {
        if (!overlaps(segment.box, quadrant)) continue;
        const [a, b, c] = [subtract(segment.start, [cx, cy]), linear, quadratic]
          .map(([dx, dy]) => [dx / rx, dy / ry]);
        const dot = ([ax, ay], [bx, by]) => ax * bx + ay * by;
        addRoots([dot(a, a) - 1, 2 * dot(a, b), dot(b, b) + 2 * dot(a, c), 2 * dot(b, c), dot(c, c)]);
      }
      cuts.sort((a, b) => a - b);
    }
    // Between roots the path stays on one side. Carry that side across
    // command joins and ignore intervals that lie on the border.
    for (let i = 1; i < cuts.length; i++) {
      if (cuts[i] - cuts[i - 1] <= ROUND_OFF) continue;
      const side = sideAt(pointAt(segment, (cuts[i - 1] + cuts[i]) / 2));
      if (!side) continue;
      if (previous !== undefined && previous !== side) count++;
      previous = side;
    }
  }
  return count;
}

export function drawnPathViolatesClearance(path, rect, clearance) {
  return drawnPathRectClearance(path, rect, clearance) < clearance - 0.0001;
}

export function drawnPathRectClearance({ segments, bounds }, rect, limit = Infinity) {
  const rx = rect.x;
  const ry = rect.y;
  const rr = rx + rect.width;
  const rb = ry + rect.height;
  if (bounds[0] - rr > limit || rx - bounds[2] > limit
      || bounds[1] - rb > limit || ry - bounds[3] > limit) return Infinity;
  let nearest = Infinity;
  for (let s = 0; s < segments.length; s += 1) {
    const segment = segments[s];
    const cutoff = nearest < limit ? nearest : limit;
    const sb = segment.box;
    const bl = sb[0];
    const bt = sb[1];
    const br = sb[2];
    const bb = sb[3];
    if (rx - br > cutoff || ry - bb > cutoff || bl - rr > cutoff || bt - rb > cutoff) continue;
    if (!segment.control) {
      const d = segmentRectClearanceWithin(segment, rect, cutoff);
      if (Number.isNaN(d)) return d;
      if (d < nearest) nearest = d;
    } else {
      const sx = segment.start[0];
      const sy = segment.start[1];
      const cx = segment.control[0];
      const cy = segment.control[1];
      const ex = segment.end[0];
      const ey = segment.end[1];
      const fx = cx - sx;
      const fy = cy - sy;
      const lx = 2 * fx;
      const ly = 2 * fy;
      const qx = ex - cx - fx;
      const qy = ey - cy - fy;
      const cuts = [0, 1];
      if (bl <= rx + EPSILON && br >= rx - EPSILON) pushQuadraticCuts(cuts, sx - rx, lx, qx);
      if (bl <= rr + EPSILON && br >= rr - EPSILON) pushQuadraticCuts(cuts, sx - rr, lx, qx);
      if (bt <= ry + EPSILON && bb >= ry - EPSILON) pushQuadraticCuts(cuts, sy - ry, ly, qy);
      if (bt <= rb + EPSILON && bb >= rb - EPSILON) pushQuadraticCuts(cuts, sy - rb, ly, qy);
      if (cuts.length > 2) cuts.sort((a, b) => a - b);
      for (let index = 0; index < cuts.length; index++) {
        const start = cuts[index];
        const x0 = sx + lx * start + qx * start * start;
        const y0 = sy + ly * start + qy * start * start;
        const d0 = Math.hypot(
          Math.max(0, rx - x0, x0 - rr),
          Math.max(0, ry - y0, y0 - rb),
        );
        if (Number.isNaN(d0)) return d0;
        if (d0 < nearest) nearest = d0;
        if (!nearest) return 0;
        const end = cuts[index + 1];
        if (!(end > start)) continue;
        // Between rectangle-side intersections, the axes contributing to the
        // squared distance are fixed. Its extrema solve a cubic.
        const mid = (start + end) * 0.5;
        const mx = sx + lx * mid + qx * mid * mid;
        const my = sy + ly * mid + qy * mid * mid;
        let d0c = 0;
        let d1c = 0;
        let d2c = 0;
        let d3c = 0;
        if (mx < rx || mx > rr) {
          const a = sx - (mx < rx ? rx : rr);
          d0c += a * lx;
          d1c += lx * lx + 2 * a * qx;
          d2c += 3 * lx * qx;
          d3c += 2 * qx * qx;
        }
        if (my < ry || my > rb) {
          const a = sy - (my < ry ? ry : rb);
          d0c += a * ly;
          d1c += ly * ly + 2 * a * qy;
          d2c += 3 * ly * qy;
          d3c += 2 * qy * qy;
        }
        if (d0c || d1c || d2c || d3c) {
          const roots = polynomialRoots([d0c, d1c, d2c, d3c]);
          for (let ri = 0; ri < roots.length; ri += 1) {
            const t = roots[ri][0];
            if (t > start && t < end) {
              const xt = sx + lx * t + qx * t * t;
              const yt = sy + ly * t + qy * t * t;
              const dt = Math.hypot(
                Math.max(0, rx - xt, xt - rr),
                Math.max(0, ry - yt, yt - rb),
              );
              if (Number.isNaN(dt)) return dt;
              if (dt < nearest) nearest = dt;
            }
          }
        }
      }
    }
    if (!nearest) return nearest;
  }
  return nearest;
}

export function hasNewPinnedLabelCompetitor(owner, before, after) {
  const tolerance = 0.0001;
  const beforeLimit = before.distance + tolerance;
  const afterLimit = after.distance + tolerance;
  for (const [route, path] of after.paths) {
    if (route === owner) continue;
    const nextGap = drawnPathRectClearance(path, after.rect, afterLimit);
    if (nextGap > afterLimit) continue;
    const previous = before.paths.get(route);
    const prevGap = previous ? drawnPathRectClearance(previous, before.rect, beforeLimit) : Infinity;
    if (prevGap > beforeLimit || nextGap + tolerance < prevGap
      || (prevGap + tolerance >= before.distance && nextGap + tolerance < after.distance)) return true;
  }
  return false;
}

export function pinnedLabelFitsNewRoute(owner, { rect, distance, paths }, halfStroke, maxDistance) {
  if (distance < halfStroke || distance > maxDistance) return false;
  const limit = distance + 0.0001;
  for (const [route, path] of paths) {
    if (route !== owner && drawnPathRectClearance(path, rect, limit) <= limit) return false;
  }
  return true;
}

function lineCurveRoots(line, curve, consume) {
  const u = subtract(line.end, line.start);
  const axis = Math.abs(u[0]) >= Math.abs(u[1]) ? 0 : 1;
  const terms = [subtract(curve.start, line.start), ...curveTerms(curve)].map(vector => cross(u, vector));
  return polynomialRoots(terms, consume).flatMap(([t, changesSide]) => {
    const s = (pointAt(curve, t)[axis] - line.start[axis]) / u[axis];
    return inUnit(s) ? [[s, t, changesSide]] : [];
  });
}

function curveRoots(first, second, consume) {
  const [linear, quadratic] = curveTerms(first);
  const det = cross(linear, quadratic);
  const terms = [subtract(second.start, first.start), ...curveTerms(second)];
  // In the first curve's affine basis its coordinates are (t, t²).
  // Substituting the second curve into y - x² gives a univariate quartic.
  const x = terms.map(vector => cross(vector, quadratic) / det);
  const y = terms.map(vector => cross(linear, vector) / det);
  const implicit = Array.from({ length: 5 }, (_, degree) => {
    const parts = [y[degree] ?? 0, ...x.map((value, index) => -value * (x[degree - index] ?? 0))];
    const value = parts.reduce((sum, term) => sum + term, 0);
    const magnitude = parts.reduce((sum, term) => sum + Math.abs(term), 0);
    return Math.abs(value) <= ROUND_OFF * magnitude ? 0 : value;
  });
  return polynomialRoots(implicit, consume).flatMap(([s, changesSide]) => {
    const t = (x[2] * s + x[1]) * s + x[0];
    return inUnit(t) ? [[t, s, changesSide]] : [];
  });
}

function branch(segment, t, sign) {
  const [linear, quadratic] = segment.control ? curveTerms(segment) : [subtract(segment.end, segment.start), [0, 0]];
  const direction = linear.map((component, axis) => sign * (component + 2 * t * quadratic[axis]));
  const speed = Math.hypot(...direction);
  if (!speed) return { angle: Math.atan2(quadratic[1], quadratic[0]), curvature: 0, slope: 0 };
  const [x, y] = direction.map(component => component / speed);
  const curvature = cross([x, y], quadratic) / (speed * speed);
  const along = x * quadratic[0] + y * quadratic[1];
  return { angle: Math.atan2(y, x), curvature, slope: -2 * along * curvature / (speed * speed) };
}

function raysAt(segments, index, t) {
  const segment = segments[index];
  if (t <= EPSILON) return index ? [branch(segments[index - 1], 1, -1), branch(segment, 0, 1)] : null;
  if (t >= 1 - EPSILON) return segments[index + 1] ? [branch(segment, 1, -1), branch(segments[index + 1], 0, 1)] : null;
  return [branch(segment, t, -1), branch(segment, t, 1)];
}

function alternating(left, right) {
  if (!left || !right) return false;
  // Put the angular cut in the largest gap so coincident tangents sort
  // together. For a tangent, compare the first two normal coefficients as
  // a function of distance along the shared tangent. Equal coefficients
  // describe the same local line or parabola and do not separate the rays.
  const rays = [...left, ...right].map((ray, index) => ({ ...ray, left: index < 2 })).sort((a, b) => a.angle - b.angle);
  const turn = 2 * Math.PI;
  const gaps = rays.map((ray, index) => rays[(index + 1) % 4].angle - ray.angle + (index === 3 ? turn : 0));
  const origin = rays[(gaps.indexOf(Math.max(...gaps)) + 1) % 4].angle;
  const tolerance = (a, b) => Math.abs(a - b) <= ROUND_OFF * Math.max(Math.abs(a), Math.abs(b));
  const order = (a, b) => {
    const angle = ((a.angle - origin + turn) % turn) - ((b.angle - origin + turn) % turn);
    if (Math.abs(angle) > ROUND_OFF) return angle;
    if (!tolerance(a.curvature, b.curvature)) return a.curvature - b.curvature;
    return tolerance(a.slope, b.slope) ? 0 : a.slope - b.slope;
  };
  rays.sort(order);
  return rays.every((ray, index) => {
    const next = rays[(index + 1) % 4];
    return ray.left !== next.left && order(ray, next) !== 0;
  });
}

export function visibleCrossings(left, right, limit = Infinity, consume = null) {
  const hits = [];
  if (!overlaps(left.bounds, right.bounds)) return hits;
  for (let i = 0; i < left.segments.length; i++) {
    const a = left.segments[i];
    for (let j = 0; j < right.segments.length; j++) {
      const b = right.segments[j];
      if (consume && !consume()) return hits;
      if (!overlaps(a.box, b.box)) continue;
      const roots = a.control && b.control ? curveRoots(a, b, consume)
        : b.control ? lineCurveRoots(a, b, consume) : a.control ? lineCurveRoots(b, a, consume).map(([s, t, changesSide]) => [t, s, changesSide]) : lineRoots(a, b);
      for (const [t, s, changesSide = true] of roots) {
        // The solver admits interior roots only when the paths change
        // sides. At command boundaries use both adjacent directions.
        const direct = t > EPSILON && t < 1 - EPSILON && s > EPSILON && s < 1 - EPSILON;
        if (direct ? !changesSide : !alternating(raysAt(left.segments, i, t), raysAt(right.segments, j, s))) continue;
        const point = pointAt(a, t);
        if (hits.some(hit => coincides(point, hit.point))) continue;
        hits.push({
          point,
          leftSegment: (t > 0.5 ? a.nextSourceSegment : undefined) ?? a.sourceSegment ?? i,
          rightSegment: (s > 0.5 ? b.nextSourceSegment : undefined) ?? b.sourceSegment ?? j,
        });
        if (hits.length >= limit) return hits;
      }
    }
  }
  return hits;
}
