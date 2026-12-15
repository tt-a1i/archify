import { CHEVRON_POLYGON } from './arrowhead.mjs';
import { roundedPath, roundedPathSegments } from './geometry.mjs';

// Corner radius for orthogonal bends. Each corner is clamped to a fraction
// of its shorter neighbouring segment so that two corners sharing a segment
// can never meet, loop or kink.
export const CONNECTOR_CORNER_RADIUS = 12;
// The final corner also leaves a straight approach for the chevron.
export const CONNECTOR_CORNER_CLAMP = Object.freeze({ segment: 0.48, approach: 20 });

export const PORT_DOT_RADIUS = 2.4;
// The dot sits just outside the card border along the departure direction:
// edges paint beneath cards, so a centred dot would be half hidden.
const PORT_DOT_OFFSET = 3;
// Departure ports closer than this to another route end read as clutter.
const PORT_DOT_CLEARANCE = 8;

export const JUNCTION_DOT_RADIUS = 3.2;
export const JUNCTION_HALO_WIDTH = 1.8;
// A shared run shorter than this is not a visible stem.
const MINIMUM_SHARED_RUN = 4;
// Distance a junction keeps from the shared port dot or arrowhead tip.
const JUNCTION_CLEARANCE = { forward: PORT_DOT_OFFSET + PORT_DOT_RADIUS + 3.2 + 2, backward: 15 };
const BASE_TONES = ['default', 'emphasis', 'security', 'dashed'];

export function connectorPath(points, radius = CONNECTOR_CORNER_RADIUS, clamp = CONNECTOR_CORNER_CLAMP) {
  return roundedPath(points, radius, clamp);
}

export function connectorPathSegments(points, radius = CONNECTOR_CORNER_RADIUS, clamp = CONNECTOR_CORNER_CLAMP) {
  return roundedPathSegments(points, radius, clamp);
}

export function connectorCornerRadius(points, radius = CONNECTOR_CORNER_RADIUS, clamp = CONNECTOR_CORNER_CLAMP) {
  const corners = [];
  for (let index = 1; index < points.length - 1; index += 1) {
    const [px, py] = points[index - 1];
    const [cx, cy] = points[index];
    const [nx, ny] = points[index + 1];
    const segment = typeof clamp === 'number' ? clamp : clamp.segment;
    const nextLength = Math.hypot(nx - cx, ny - cy);
    let r = Math.min(radius, Math.hypot(cx - px, cy - py) * segment, nextLength * segment);
    if (typeof clamp !== 'number' && clamp.approach && index === points.length - 2) {
      r = Math.min(r, Math.max(nextLength - clamp.approach, nextLength * 0.25));
    }
    corners.push(r < 1 ? 0 : r);
  }
  return corners;
}

export function chevronMarkerShape(tone) {
  return `<polygon points="${CHEVRON_POLYGON}" class="m-${tone}" />`;
}

export function portMarkerId(tone) {
  return `edge-port-${tone}`;
}

function portMarker(tone) {
  const size = 2 * (PORT_DOT_RADIUS + 0.6);
  const center = size / 2;
  return `
          <marker id="${portMarkerId(tone)}" data-connector-port="" markerUnits="userSpaceOnUse" viewBox="0 0 ${size} ${size}" markerWidth="${size}" markerHeight="${size}" refX="${center - PORT_DOT_OFFSET}" refY="${center}" orient="auto">
            <circle cx="${center}" cy="${center}" r="${PORT_DOT_RADIUS}" class="m-${tone}" />
          </marker>`;
}

export function portMarkerDefinitions(tones = BASE_TONES) {
  return tones.map(portMarker).join('');
}

// The port dot follows the tone of the arrowhead marker the edge ends with.
export function markerTone(markerId) {
  const id = String(markerId).replace(/-fixed$/, '');
  if (id === 'arrowhead') return 'default';
  const change = id.match(/^arrowhead-(change-(?:added|modified|removed))$/);
  if (change) return change[1];
  const base = id.match(/^arrowhead-(emphasis|security|dashed)$/);
  return base ? base[1] : 'default';
}

const pointKey = ([x, y]) => `${Math.round(x * 100) / 100},${Math.round(y * 100) / 100}`;

// Decide which routes receive a departure dot. Coincident starts share one
// visual dot; a start crowded by a different route end stays plain so
// parallel ports never collide.
export function portDotRoutes(routes) {
  const allowed = new Set();
  routes.forEach((route, index) => {
    if (!route || route.points.length < 2) return;
    const start = route.points[0];
    const key = pointKey(start);
    const crowded = routes.some((other, otherIndex) => {
      if (!other || otherIndex === index || other.points.length < 2) return false;
      return [other.points[0], other.points.at(-1)].some((point, end) => {
        if (!end && pointKey(point) === key) return false;
        return Math.hypot(point[0] - start[0], point[1] - start[1]) < PORT_DOT_CLEARANCE;
      });
    });
    if (!crowded) allowed.add(index);
  });
  return allowed;
}

export function portMarkerAttr(allowed, index, markerId) {
  return allowed.has(index) ? ` marker-start="url(#${portMarkerId(markerTone(markerId))})"` : '';
}

function direction(a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const length = Math.hypot(dx, dy);
  return length ? [dx / length, dy / length, length] : null;
}

// Walk two polylines from their common start while they stay collinear and
// return the point where the first of them leaves the shared stem: the
// divergence vertex pulled back by the larger drawn corner radius there.
function divergence(a, b, cornersA, cornersB, clearance) {
  const same = (p, q) => Math.abs(p[0] - q[0]) < 1e-6 && Math.abs(p[1] - q[1]) < 1e-6;
  let i = 0, j = 0, point = a[0], shared = 0, back = null;
  while (i < a.length - 1 && j < b.length - 1) {
    const da = direction(point, a[i + 1]);
    const db = direction(point, b[j + 1]);
    if (!da) { i += 1; continue; }
    if (!db) { j += 1; continue; }
    if (Math.abs(da[0] - db[0]) > 1e-6 || Math.abs(da[1] - db[1]) > 1e-6) break;
    const step = Math.min(da[2], db[2]);
    point = [point[0] + da[0] * step, point[1] + da[1] * step];
    shared += step;
    back = da;
    if (same(point, a[i + 1])) i += 1;
    if (same(point, b[j + 1])) j += 1;
  }
  // A route that ends on the stem is an endpoint, not a branch.
  if (!back || i >= a.length - 1 || j >= b.length - 1 || shared < MINIMUM_SHARED_RUN) return null;
  const turnA = i > 0 && same(point, a[i]), turnB = j > 0 && same(point, b[j]);
  const offset = Math.max(turnA ? cornersA[i - 1] : 0, turnB ? cornersB[j - 1] : 0);
  // Keep the dot clear of the departure port dot or the arrowhead.
  if (shared - offset < clearance) return null;
  // The shorter neighbouring segment of each turning route bounds the corner a
  // differently-styled surface (the hand-drawn presets) may draw there.
  const span = (route, k) => Math.min(Math.hypot(route[k][0] - route[k - 1][0], route[k][1] - route[k - 1][1]),
    Math.hypot(route[k + 1][0] - route[k][0], route[k + 1][1] - route[k][1]));
  const limits = [turnA ? span(a, i) : null, turnB ? span(b, j) : null].filter(value => value !== null);
  return { point: [point[0] - back[0] * offset, point[1] - back[1] * offset], vertex: point, back, limits, shared };
}

// Branch (shared start) and merge (shared end) dots for routes that run
// together on one stem before separating. Each route supplies its points,
// tone, edge key and the corner radius its renderer draws with.
export function connectorJunctions(routes) {
  const junctions = new Map();
  const prepared = routes.filter(Boolean).map(route => ({
    ...route,
    forward: route.points,
    backward: [...route.points].reverse(),
    corners: connectorCornerRadius(route.points, route.radius ?? CONNECTOR_CORNER_RADIUS, route.clamp ?? CONNECTOR_CORNER_CLAMP),
  }));
  for (const [end, pick] of [['start', 'forward'], ['end', 'backward']]) {
    const groups = new Map();
    for (const route of prepared) {
      if (route.points.length < 2) continue;
      const key = pointKey(route[pick][0]);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(route);
    }
    for (const group of groups.values()) {
      for (let x = 0; x < group.length; x += 1) {
        for (let y = x + 1; y < group.length; y += 1) {
          const a = group[x], b = group[y];
          const cornersA = pick === 'forward' ? a.corners : [...a.corners].reverse();
          const cornersB = pick === 'forward' ? b.corners : [...b.corners].reverse();
          const split = divergence(a[pick], b[pick], cornersA, cornersB, JUNCTION_CLEARANCE[pick]);
          if (!split) continue;
          const key = pointKey(split.point);
          const existing = junctions.get(key);
          // Reuse the member set in place: wide fans revisit one junction per
          // pair, so copying it each time made discovery cubic in group size.
          const keys = existing?.keys ?? new Set();
          keys.add(a.key);
          keys.add(b.key);
          const tone = (existing ? existing.tone === a.tone : true) && a.tone === b.tone ? a.tone : 'default';
          const round = value => Math.round(value * 100) / 100;
          junctions.set(key, {
            point: split.point.map(round), vertex: split.vertex.map(round), back: split.back.slice(0, 2).map(round),
            limit: round(Math.min(...(existing ? [existing.limit] : []), ...split.limits, split.shared)), keys, tone, end,
          });
        }
      }
    }
  }
  return [...junctions.values()];
}

export function renderConnectorJunctions(junctions, indent = '        ') {
  if (!junctions.length) return '';
  const dots = junctions.map(({ point: [cx, cy], vertex, back, limit, keys, tone, end, className, attrs }) => {
    const paintClass = typeof className === 'string' && className.length > 0 ? className : `m-${tone}`;
    const extra = typeof attrs === 'string' && attrs.length > 0 ? ` ${attrs}` : '';
    return `${indent}  <circle data-connector-junction="${end === 'start' ? 'branch' : 'merge'}" data-junction-keys="${[...keys].join(' ')}" data-junction-vertex="${vertex.join(' ')}" data-junction-back="${back.join(' ')}" data-junction-limit="${limit}"${extra} cx="${cx}" cy="${cy}" r="${JUNCTION_DOT_RADIUS}" class="${paintClass}" stroke="var(--mask)" stroke-width="${JUNCTION_HALO_WIDTH * 2}" paint-order="stroke"/>`;
  });
  return `${indent}<g data-graph-role="connector-junctions" aria-hidden="true" pointer-events="none">\n${dots.join('\n')}\n${indent}</g>`;
}

// Full pill plates: the radius is half the plate height. The tone class
// tints the hairline border towards the edge colour.
export function edgeLabelPillAttrs(height, variant) {
  const tone = BASE_TONES.includes(variant) ? variant : 'default';
  return { rx: Math.round((height / 2) * 100) / 100, className: `c-mask c-pill c-pill-${tone}` };
}
