import { connectorPath } from '../shared/connector-style.mjs';
import { hasAuthoredLabelPlacement, labelPoint } from '../shared/geometry.mjs';
import { boundaryInsets } from './automatic-placement.mjs';
import { labelStation } from './layered-text.mjs';
import { assignRoutes, near } from './route-exchange.mjs';

function rect(left, top, right, bottom) {
  return { left, top, right, bottom };
}

function obstacles(boxes, frames) {
  const cards = [...boxes.values()].map(c => rect(c.x, c.y, c.x + c.width, c.y + c.height));
  const entries = frames.map(frame => {
    const group = frame.wraps.map(id => boxes.get(id));
    const { side, top, bottom } = boundaryInsets(frame.pad, true);
    return {
      frame,
      members: new Set(frame.wraps),
      x: Math.min(...group.map(n => n.x)) - side,
      y: Math.min(...group.map(n => n.y)) - top,
      r: Math.max(...group.map(n => n.x + n.width)) + side,
      b: Math.max(...group.map(n => n.y + n.height)) + bottom,
    };
  });
  // Mirror containNestedBoundaryFrames so outer nested borders match the final SVG.
  for (const child of [...entries].sort((a, b) => a.members.size - b.members.size)) {
    for (const parent of entries) {
      if (child.members.size >= parent.members.size) continue;
      if (![...child.members].every(id => parent.members.has(id))) continue;
      const autoPad = parent.frame.pad === undefined;
      parent.x = Math.min(parent.x, child.x - 8);
      parent.y = Math.min(parent.y, child.y - (autoPad ? 24 : 8));
      parent.r = Math.max(parent.r, child.r + 8);
      parent.b = Math.max(parent.b, child.b + 8);
    }
  }
  const borders = entries.flatMap(({ x, y, r, b }) => [
    rect(x, y, x, b), rect(r, y, r, b), rect(x, y, r, y), rect(x, b, r, b),
  ]);
  return { cards, borders, right: Math.max(...cards.map(c => c.right)) + 60 };
}

// The station travels with its path. Reserve the arrow approach and both
// rounded corners. Only interrupt the straight part of its own shaft.
function stations(segments, label, obstacles, anchor) {
  if (!label) return [null];
  const { width, height } = label;
  const results = [];
  function tryAt(x, y, cost) {
    const box = rect(x - width / 2, y - height / 2, x + width / 2, y + height / 2);
    if (box.left < 12 || box.right > obstacles.right || box.top < 12
        || obstacles.cards.some(c => near(c, box, 5))
        || obstacles.borders.some(b => near(b, box, 4))) return;
    box.cost = cost;
    results.push(box);
  }
  const clearOfCorners = box => segments.every(s => !near(box, s, 4)
    || (s.top === s.bottom ? s.left < box.left && s.right > box.right : s.top < box.top && s.bottom > box.bottom));
  if (anchor) {
    // The editor stores the middle text baseline, three units below
    // the mask center. Never slide a relative caption off its anchor.
    tryAt(anchor[0], anchor[1] - 3, 0);
    return results.filter(box => segments.some(s => near(box, s, 5)) && clearOfCorners(box));
  }
  for (let i = 0; i < segments.length; i++) {
    const s = segments[i];
    const horizontal = s.top === s.bottom;
    const start = i === 0 ? 10 : 9;
    const end = i + 1 === segments.length ? 18 : 9;
    const half = (horizontal ? width : height) / 2;
    const low = (horizontal ? s.left : s.top) + half + (s.forward ? start : end);
    const high = (horizontal ? s.right : s.bottom) - half - (s.forward ? end : start);
    if (high < low) continue;
    const x = horizontal ? (low + high) / 2 : s.left;
    const y = horizontal ? s.top : (low + high) / 2;
    tryAt(x, y, 0);
    if (high - low >= 28) {
      tryAt(horizontal ? low : x, horizontal ? y : low, 3);
      tryAt(horizontal ? high : x, horizontal ? y : high, 3);
    }
    if (horizontal) {
      tryAt(x, y + height / 2 + 4, 7);
      tryAt(x, y - height / 2 - 4, 7);
    } else {
      tryAt(x + width / 2 + 4, y, 6);
      tryAt(x - width / 2 - 4, y, 6);
    }
  }
  return results.filter(clearOfCorners).sort((a, b) => a.cost - b.cost);
}

function axisTracks(cards, horizontal) {
  const tracks = new Set();
  for (const c of cards) {
    const start = horizontal ? c.y : c.x;
    const end = horizontal ? c.bottom : c.x + c.width;
    for (const d of (horizontal ? [20, 35, 50, 65] : [20, 40, 54])) {
      tracks.add(start - d);
      tracks.add(end + d);
    }
  }
  return [...tracks].sort((a, b) => a - b);
}

function exits([x, y], [u, v], c) {
  return (x === u && (y === c.y ? v < y : y === c.y + c.height && v > y))
    || (y === v && (x === c.x ? u < x : x === c.x + c.width && u > x));
}

function horizontalPorts(a, direction) {
  const quarter = (direction || 1) * Math.round(a.width / 4);
  const corner = (direction || 1) * (a.width / 2 - 14);
  return [0, quarter, -quarter, corner, -corner];
}

function verticalPorts(a, b) {
  const border = Math.floor(Math.min(a.height, b.height) / 2 - 8);
  return [0, border, -border];
}

// Generate only orthogonal paths that approach the correct face, with
// room for rounded corners, a visible marker and a caption on this path.
function routes(a, b, label, scene, edge) {
  const candidates = [];
  const pinned = hasAuthoredLabelPlacement(edge);
  const dx = Math.sign(b.cx - a.cx), dy = Math.sign(b.cy - a.cy);
  const sx = a.cx + dx * a.width / 2, ex = b.cx - dx * b.width / 2;
  const sy = a.cy + dy * a.height / 2, ey = b.cy - dy * b.height / 2;
  const xs = horizontalPorts(a, dx);
  const faces = verticalPorts(a, b);
  const portCost = ([x, y], card) => x === card.x || x === card.x + card.width
    ? (dy ? 5 : 0) + Math.abs(y - card.cy) / 3 : Math.abs(x - card.cx) / 12;

  function offer(points) {
    if (!exits(points[0], points[1], a) || !exits(points.at(-1), points.at(-2), b)) return;
    let length = 0;
    const segments = [];
    const bounds = rect(Infinity, Infinity, -Infinity, -Infinity);
    for (let i = 1; i < points.length; i++) {
      const [x, y] = points[i - 1], [u, v] = points[i];
      const span = Math.abs(u - x) + Math.abs(v - y);
      if (span < (i === 1 ? 14 : i === points.length - 1 ? 20 : 16)) return;
      length += span;
      const s = rect(Math.min(x, u), Math.min(y, v), Math.max(x, u), Math.max(y, v));
      s.forward = u > x || v > y;
      s.vertical = x === u;
      s.tip = i === points.length - 1;
      for (const c of scene.cards) {
        if (near(c, s, 10) && !(i === 1 && c.left === a.x && c.top === a.y)
            && !(i === points.length - 1 && c.left === b.x && c.top === b.y)) return;
      }
      for (const border of scene.borders) {
        if ((s.top === s.bottom) === (border.top === border.bottom) && near(s, border, 5)) return;
      }
      bounds.left = Math.min(bounds.left, s.left);
      bounds.top = Math.min(bounds.top, s.top);
      bounds.right = Math.max(bounds.right, s.right);
      bounds.bottom = Math.max(bounds.bottom, s.bottom);
      segments.push(s);
    }
    const slots = stations(segments, label, scene, pinned && labelPoint(edge, points));
    if (!slots.length) return;
    const bends = points.length - 2;
    const cost = length / 9 + bends * 12 + portCost(points[0], a) + portCost(points.at(-1), b);
    candidates.push({ cost, points, segments, slots, bounds });
  }

  if (!dx) for (const off of xs) offer([[a.cx + off, sy], [a.cx + off, ey]]);
  if (!dy) for (const off of faces) offer([[sx, a.cy + off], [ex, b.cy + off]]);
  if (dx && dy) {
    for (const x of xs) for (const y of faces) {
      offer([[a.cx + x, sy], [a.cx + x, b.cy - y], [ex, b.cy - y]]);
      offer([[sx, a.cy + y], [b.cx - x, a.cy + y], [b.cx - x, ey]]);
    }
  }
  const xTracks = scene.xTracks.filter(x => dx ? (x - sx) * dx > 0 && (ex - x) * dx > 0 : Math.abs(x - a.cx) < a.width / 2 + 80);
  const yTracks = scene.yTracks.filter(y => dy ? (y - sy) * dy > 0 && (ey - y) * dy > 0 : Math.abs(y - a.cy) < a.height / 2 + 80);
  for (const y of yTracks) {
    const from = dy || Math.sign(y - a.cy);
    const to = -dy || from;
    for (const x of xs) for (const u of xs) {
      if ((x * dx < 0 || u * dx < 0) && x && u) continue;
      if (!dx && (x === -u || Math.abs(x + u) > a.width - 45)) continue;
      offer([[a.cx + x, a.cy + from * a.height / 2], [a.cx + x, y], [b.cx - u, y], [b.cx - u, b.cy + to * b.height / 2]]);
    }
  }
  for (const x of xTracks) {
    const from = dx || Math.sign(x - a.cx);
    const to = -dx || from;
    for (const y of faces) for (const v of faces) {
      offer([[a.cx + from * a.width / 2, a.cy + y], [x, a.cy + y], [x, b.cy - v], [b.cx + to * b.width / 2, b.cy - v]]);
    }
  }
  // Nearby connections may be crowded around a hub. Leave either
  // endpoint vertically and arrive through a side channel.
  function elbows(start, end, flip) {
    const sign = Math.sign(end.cx - start.cx), up = Math.sign(end.cy - start.cy);
    const nearTracks = scene.yTracks.filter(y => {
      const dist = Math.abs(y - start.cy) - start.height / 2;
      return dist < 84 && dist > 14 && (!up || (y - start.cy) * up > 0);
    });
    for (const x of scene.xTracks) {
      const dist = Math.abs(x - end.cx) - end.width / 2;
      if (dist < 16 || dist > 66 || (end.cx - x) * sign < 0) continue;
      for (const y of nearTracks) {
        if (up && (end.cy - y) * up < 20) continue;
        for (const off of xs.slice(0, 3)) {
          const ax = start.cx + off;
          const ay = start.cy + Math.sign(y - start.cy) * start.height / 2;
          const bx = end.cx + Math.sign(x - end.cx) * end.width / 2;
          for (const v of faces) {
            if (v && (off || (!up && Math.sign(v) !== Math.sign(y - end.cy)))) continue;
            const points = [[ax, ay], [ax, y], [x, y], [x, end.cy + v], [bx, end.cy + v]];
            offer(flip ? points.reverse() : points);
          }
        }
      }
    }
  }
  elbows(a, b, false);
  elbows(b, a, true);
  // Allow a bypass around an intervening rank.
  if (Math.abs(a.rank - b.rank) >= 2) {
    const starts = yTracks.filter(y => Math.abs(y - sy) <= 75);
    const ends = yTracks.filter(y => Math.abs(y - ey) <= 75);
    for (const x of scene.xTracks) {
      if (x <= Math.min(a.x, b.x) - 56 || x >= Math.max(a.x, b.x) + a.width + 56) continue;
      for (const y of starts) for (const v of ends) {
        offer([[a.cx, sy], [a.cx, y], [x, y], [x, v], [b.cx, v], [b.cx, ey]]);
      }
    }
  }
  return candidates.sort((a, b) => a.cost - b.cost);
}

function side(tip, next) {
  if (tip[0] === next[0]) return tip[1] < next[1] ? 'bottom' : 'top';
  return tip[0] < next[0] ? 'right' : 'left';
}

export function routeLayers({ boxes, rows }, edges, frames) {
  const peers = new Map([...boxes.keys()].map(id => [id, []]));
  for (const { from, to } of edges) {
    peers.get(from).push(boxes.get(to));
    peers.get(to).push(boxes.get(from));
  }
  // Two edges cannot leave through the same port. All cards have the
  // same width, but a shorter neighbor may introduce extra side ports.
  // Leave overloaded tiers to the bank router before searching for paths.
  for (const [id, neighbors] of peers) {
    const box = boxes.get(id);
    const sides = new Set(neighbors.flatMap(peer => verticalPorts(box, peer)));
    if (neighbors.length > 2 * (horizontalPorts(box, 1).length + sides.size)) return;
  }
  const scene = {
    ...obstacles(boxes, frames),
    xTracks: axisTracks(boxes.values(), false),
    yTracks: axisTracks(rows, true),
  };
  const plan = [];
  for (const edge of edges) {
    const a = boxes.get(edge.from), b = boxes.get(edge.to);
    const span = Math.abs(b.cx - a.cx) - a.width;
    const label = labelStation(edge, span >= 142 && span < 204 ? span : 0);
    const options = routes(a, b, label, scene, edge);
    if (!options.length) return;
    plan.push({ edge, label, routes: options });
  }
  if (!assignRoutes(plan, peers)) return;
  const paths = new Map();
  for (const { edge, label, choice: { points, slot } } of plan) {
    const station = slot && { ...label, x: slot.left, y: slot.top,
      lx: slot.left + label.width / 2, ly: slot.top + label.height / 2 + 3 };
    paths.set(edge, { points, d: connectorPath(points), station });
  }
  return {
    pathFor: edge => paths.get(edge),
    connectionEndpointSide(edge, end) {
      const { points } = paths.get(edge);
      return end === 'source' ? side(points[0], points[1]) : side(points.at(-1), points.at(-2));
    },
  };
}
