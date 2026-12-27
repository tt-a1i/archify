import { connectorPath, CONNECTOR_CORNER_RADIUS } from '../shared/connector-style.mjs';
import { hasAuthoredLabelPlacement, labelPoint } from '../shared/geometry.mjs';
import { minimumReadableSourceTextPx } from '../shared/desktop-readability.mjs';
import { frameBounds, layout, measureBoundaryTitle } from './architecture-boundaries.mjs';
import { labelStation } from './layered-text.mjs';
import { assignRoutes, bendCost, crossingCost, near } from './route-exchange.mjs';
import { BYPASS_CLEARANCE, OUTLINE_RUN_GAP, READABLE_FRAME_GAP, READABLE_PORT_GAP, reciprocalPair } from './routing-geometry.mjs';
import { gridStationGaps, stationGaps } from './grid-metrics.mjs';

export { stationGaps };
const outerGap = 24;

export function hasReplyCaption(edge, edges) {
  return edge.label && !hasAuthoredLabelPlacement(edge)
    && edges.some(other => reciprocalPair(edge, other) && other.label && !hasAuthoredLabelPlacement(other));
}

function rect(left, top, right, bottom) {
  return { left, top, right, bottom };
}

function obstacles(boxes, frames, grid) {
  const cards = [...boxes.values()].map(c => rect(c.x, c.y, c.x + c.width, c.y + c.height));
  const entries = grid ? frames : frameBounds(frames, boxes, { whollyInferred: true, enforcesBoundaryTitleComposition: true });
  const right = Math.max(...cards.map(c => c.right)) + 60;
  const minimumFont = minimumReadableSourceTextPx(right);
  const titleTracks = [], titleInsets = [];
  for (const frame of entries) {
    const title = measureBoundaryTitle(frame, minimumFont);
    if (frame.wraps.length > 1) titleInsets.push(rect(title.x, title.y, title.x + title.width, title.y + title.height));
    // A central entrance on a short rail can block the title on both sides.
    const space = title.width + layout.boundaryLabelFrameInset + 4;
    if (space * 2 > frame.width) {
      titleTracks.push(rect(frame.x + frame.width - space, title.y, frame.x + space, title.y + title.height));
    }
  }
  const borders = entries.flatMap(({ x, y, width, height }) => {
    const r = x + width, b = y + height;
    return [rect(x, y, x, b), rect(r, y, r, b), rect(x, y, r, y), rect(x, b, r, b)];
  });
  return { cards, borders, frames: entries, titleTracks, titleInsets, right };
}

// The station travels with its path. Reserve the arrow approach and both
// rounded corners. Only interrupt the straight part of its own shaft.
function stations(segments, label, obstacles, anchor, paired, sideEntry) {
  if (!label) return [null];
  const { width, height } = label;
  const straight = segments.length === 1;
  const results = [];
  const gaps = obstacles.grid ? gridStationGaps : stationGaps;
  function tryAt(x, y, cost) {
    const box = rect(x - width / 2, y - height / 2, x + width / 2, y + height / 2);
    if (box.left < 12 || box.right > obstacles.right || box.top < 12
        || obstacles.cards.some(c => near(c, box, 10))
        || obstacles.borders.some(b => near(b, box, gaps.border))) return;
    // A third track beside a request/reply pair can make either caption
    // look attached to the wrong shaft. Reserve the same gap on both sides.
    box.verticalTrackGap = paired && straight ? 10 : 8;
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
  // Matching end insets put both captions on the same baseline and leave
  // the departure dot as much space as the opposing arrowhead.
  const verticalStart = paired ? gaps.verticalTip : gaps.verticalStart;
  for (let i = 0; i < segments.length; i++) {
    const s = segments[i];
    const horizontal = s.top === s.bottom;
    const start = i === 0 ? (horizontal ? gaps.start : verticalStart) : 9;
    const end = i + 1 === segments.length ? (horizontal ? gaps.tip : gaps.verticalTip) : 9;
    const half = (horizontal ? width : height) / 2;
    const min = horizontal ? s.left : s.top, max = horizontal ? s.right : s.bottom;
    const low = min + half + (s.forward ? start : end);
    const high = max - half - (s.forward ? end : start);
    if (high < low) continue;
    const x = horizontal ? (low + high) / 2 : s.left;
    const y = horizontal ? s.top : (low + high) / 2;
    // A straight link can use any open strip between frames. On a bent
    // link, recenter only a vertical caption already tight against a rim.
    if ((straight || !horizontal) && obstacles.frames.length) {
      const rims = obstacles.borders.filter(b => (b.left === b.right) === horizontal && near(b, s, 1))
        .map(b => horizontal ? b.left : b.top).sort((a, b) => a - b);
      // On an approach with one rim, try the clear strip from the end
      // of the curve to the rim before falling back to either extreme.
      if (!straight && rims.length === 1 && (i === 0 || s.tip)) {
        const tangent = s.forward === s.tip ? min + CONNECTOR_CORNER_RADIUS : max - CONNECTOR_CORNER_RADIUS;
        const middle = (tangent + rims[0]) / 2;
        if (middle >= low && middle <= high) tryAt(x, middle, 2);
      }
      // Allow for the marker on either end of the open strip. For a
      // vertical pair, leave the rim free for a same-tier approach.
      if (straight && rims.length === 1 && (horizontal || sideEntry || obstacles.grid)) {
        const outer = rims[0] - min > max - rims[0] ? min : max;
        const middle = (rims[0] + outer) / 2;
        if (Math.abs(middle - outer) >= half + Math.max(start, end)) {
          tryAt(horizontal ? middle : x, horizontal ? y : middle, 0);
        }
      }
      for (let j = 1; j < rims.length; j++) {
        if (!straight) {
          const gap = Math.min(y - rims[j - 1], rims[j] - y) - half;
          if (gap < 0 || gap >= READABLE_FRAME_GAP) continue;
        }
        const middle = (rims[j - 1] + rims[j]) / 2;
        if (middle >= low && middle <= high) tryAt(horizontal ? middle : x, horizontal ? y : middle, straight && !obstacles.grid ? 1 : 0);
      }
    }
    if (straight && obstacles.grid) {
      // Keep paired masks centered unless that would cover an arrow tip.
      const middle = Math.max(low, Math.min(high, (min + max) / 2));
      tryAt(horizontal ? middle : x, horizontal ? y : middle, 0);
    }
    tryAt(x, y, 0);
    if (high > low && (high - low >= 28 || straight || !results.length)) {
      tryAt(horizontal ? low : x, horizontal ? y : low, 3);
      tryAt(horizontal ? high : x, horizontal ? y : high, 3);
    }
    if (horizontal) {
      tryAt(x, y + height / 2 + 4, 7);
      tryAt(x, y - height / 2 - 4, 7);
    } else {
      const cost = paired && straight ? bendCost : 6;
      tryAt(x + width / 2 + 4, y, cost);
      tryAt(x - width / 2 - 4, y, cost);
    }
  }
  return results.filter(clearOfCorners).sort((a, b) => a.cost - b.cost);
}

function axisTracks(cards, horizontal, grid) {
  const tracks = new Set();
  const offsets = horizontal ? (grid ? [26, 40, 54, 68] : [20, 35, 50, 65]) : (grid ? [26, 40, 54] : [20, 40, 54]);
  for (const c of cards) {
    const start = horizontal ? c.y : c.x;
    const end = horizontal ? c.bottom : c.x + c.width;
    for (const d of offsets) {
      if (start - d >= 12) tracks.add(start - d);
      tracks.add(end + d);
    }
  }
  return [...tracks].sort((a, b) => a - b);
}

// Retain a tight lane when a row track just misses a rim. Move only the
// nearest track to each clearance limit so other port choices keep their rank.
function stepTracks(tracks, frames, clearance) {
  if (!frames.length) return tracks;
  return new Set(tracks.map(track => {
    let y = track;
    for (const frame of frames) {
      const bottom = frame.y + frame.height;
      if (y < frame.y) y = Math.min(y, frame.y - clearance);
      else if (y > bottom) y = Math.max(y, bottom + clearance);
    }
    const shift = Math.abs(y - track);
    return shift && tracks.some(t => Math.abs(t - y) < shift) ? track : y;
  }));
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
function routes(a, b, label, scene, edge, paired) {
  const candidates = [];
  const pinned = hasAuthoredLabelPlacement(edge);
  const shared = scene.frames.filter(f => f.wraps.includes(a.id) && f.wraps.includes(b.id));
  const dx = Math.sign(b.cx - a.cx), dy = Math.sign(b.cy - a.cy);
  const sx = a.cx + dx * a.width / 2, ex = b.cx - dx * b.width / 2;
  const sy = a.cy + dy * a.height / 2, ey = b.cy - dy * b.height / 2;
  const xs = horizontalPorts(a, dx);
  const faces = verticalPorts(a, b);
  // Mirror the two shafts across the card centre. The middle port would
  // displace a wide reply caption to the very end of the opposite shaft.
  // A grid pair has space reserved across its column. Keep wide
  // captions inside that column even when it sits against a frame.
  const pairOffset = paired && scene.grid
    ? Math.max(a.width / 4, (label.width + gridStationGaps.border) / 2)
    : Math.round(a.width / 3);
  const preferred = paired ? -dy * pairOffset : 0;
  const sideOffset = paired && !dy ? dx * Math.min(faces[1], label.height / 2 + 4) : 0;
  const sideEntry = paired && [a, b].some(c => scene.peers.get(c.id).some(p => p.cy === c.cy));
  const portCost = ([x, y], card) => x === card.x || x === card.x + card.width
    ? (dy ? 5 : 0) + Math.abs(y - card.cy - sideOffset) / 3 : Math.abs(x - card.cx - preferred) / 12;

  function offer(points, penalty = 0) {
    if (!exits(points[0], points[1], a) || !exits(points.at(-1), points.at(-2), b)) return;
    // Grid columns can differ in width. A mirrored corner port on the
    // wider card must not land outside the narrower card's face.
    if (scene.grid && [a, b].some((box, i) => {
      const [x, y] = i ? points.at(-1) : points[0];
      return x < box.x || x > box.x + box.width || y < box.y || y > box.y + box.height;
    })) return;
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
        const source = c.left === a.x && c.top === a.y;
        const target = c.left === b.x && c.top === b.y;
        if ((i === 1 && source) || (i === points.length - 1 && target)) continue;
        if (near(c, s, !scene.grid && (source || target) ? 10 : scene.bypassClearance)) return;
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
    if (bounds.left < scene.minLeft || bounds.top < scene.minTop) return;
    const slots = stations(segments, label, scene, pinned && labelPoint(edge, points), paired, sideEntry);
    if (!slots.length) return;
    const bends = points.length - 2;
    // A two-bend bypass can use one track just outside a shared rim.
    // Charge more for leaving the frame and turning around another face.
    const clearsInset = gap => shared.every(f => bounds.left >= f.x + gap && bounds.top >= f.y + gap
      && bounds.right <= f.x + f.width - gap && bounds.bottom <= f.y + f.height - gap);
    const frameCost = clearsInset(BYPASS_CLEARANCE) ? 0
      : clearsInset(0) || bends === 2 ? crossingCost : 2 * crossingCost;
    const blocksTitle = scene.titleTracks.some(t => segments.some(s => near(t, s, 2)));
    // An elbow can often take a different port on the same face and
    // leave the title at its usual inset. Keep straight shafts aligned.
    const crowdsInset = bends && scene.titleInsets.some(t => segments.some(s => near(t, s, BYPASS_CLEARANCE)));
    const cost = penalty + length / 9 + bends * bendCost + portCost(points[0], a) + portCost(points.at(-1), b)
      + frameCost + (blocksTitle ? bendCost : crowdsInset ? bendCost / 2 : 0);
    candidates.push({ cost, points, segments, slots, bounds });
  }

  if (!dx) {
    const ports = paired ? [preferred, ...xs] : xs;
    if (paired) {
      // A diagonal can take the corner port. Leave a full gap beside its
      // shaft without pushing the centered caption across the return lane.
      const diagonal = (card, sign) => scene.peers.get(card.id).some(p => p.cx !== card.cx && (p.cy - card.cy) * sign > 0);
      const inner = Math.floor(Math.max(...xs) - label.width / 2 - READABLE_PORT_GAP);
      if (inner > 0 && (diagonal(a, dy) || diagonal(b, -dy))) ports.push(-dy * inner);
    }
    for (const off of ports) offer([[a.cx + off, sy], [a.cx + off, ey]]);
  }
  if (!dy) {
    const ports = sideOffset && !faces.includes(sideOffset) ? [sideOffset, ...faces] : faces;
    for (const off of ports) offer([[sx, a.cy + off], [ex, b.cy + off]]);
  }
  if (dx && dy) {
    // Staggered members of a frame can still share a straight shaft
    // if their facing ports overlap by at least the caption width.
    const overlap = a.width - Math.abs(a.cx - b.cx);
    if (shared.length && !pinned && overlap >= Math.max(2 * READABLE_PORT_GAP, label?.width ?? 0)) {
      const x = (a.cx + b.cx) / 2;
      offer([[x, sy], [x, ey]]);
    }
    // A caption on the vertical leg may need more inset from the frame
    // than the corner port provides, while leaving the central ports free.
    const elbows = label && scene.frames.length ? [...xs, dx * Math.round(a.width / 3)] : xs;
    for (const x of elbows) for (const y of faces) {
      offer([[a.cx + x, sy], [a.cx + x, b.cy - y], [ex, b.cy - y]]);
      offer([[sx, a.cy + y], [b.cx - x, a.cy + y], [b.cx - x, ey]]);
    }
  }
  const xTracks = scene.xTracks.filter(x => dx ? (x - sx) * dx > 0 && (ex - x) * dx > 0 : Math.abs(x - a.cx) < a.width / 2 + 80);
  const yTracks = scene.yTracks.filter(y => dy ? (y - sy) * dy > 0 && (ey - y) * dy > 0 : Math.abs(y - a.cy) < a.height / 2 + 80);
  let elbowTracks = scene.xTracks;
  const rankGap = Math.abs(a.rank - b.rank);
  if (!dy && shared.length && !pinned) {
    const between = p => (p.cx - a.cx) * (p.cx - b.cx) < 0;
    // At a fork the side caption may fit only in the middle of the
    // gutter. Give the longer link a way around the nearer branch.
    const [branch] = scene.peers.get(a.id).filter(p => p.rank === a.rank && between(p))
      .sort((p, q) => dx * (p.cx - q.cx));
    if (branch && label) elbowTracks = [...scene.xTracks, (a.cx + branch.cx) / 2];
    // A same-tier link can close a cycle around a common dependency.
    // The usual near-row tracks cut across one of its approaches.
    for (const peer of scene.peers.get(b.id)) {
      if (peer.rank !== b.rank + 1 || !between(peer) || shared.some(f => f.wraps.includes(peer.id))) continue;
      if (scene.peers.get(peer.id).some(p => p.rank === b.rank && between(p))) {
        yTracks.push(peer.y + peer.height + outerGap);
      }
    }
  }
  const canBypass = scene.outerLane && dx && !pinned && !shared.length;
  // A second peer in the same row may occupy the direct elbow. Try
  // facing both ports toward the gap just beyond that peer's row.
  if (canBypass && rankGap === 1) for (const card of [a, b]) {
    const between = scene.peers.get(card.id).some(p => p.rank === card.rank && (p.cx - a.cx) * (p.cx - b.cx) < 0);
    if (!between) continue;
    const sign = card === a ? -dy : dy;
    for (const y of scene.yTracks) {
      const distance = (y - card.cy) * sign - card.height / 2;
      if (distance > 0 && distance < 80) yTracks.push(y);
    }
  }
  const walls = scene.frames.filter(f => (scene.grid || !shared.includes(f))
    && f.x < Math.max(a.cx, b.cx) && f.x + f.width > Math.min(a.cx, b.cx));
  for (const y of stepTracks(yTracks, walls, scene.bypassClearance)) {
    const from = Math.sign(y - a.cy);
    const to = Math.sign(y - b.cy);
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
    for (const x of elbowTracks) {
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
  // If both diagonals are busy, one link can leave by the opposite
  // face and approach its peer from the side. Try either end first,
  // so that a return path has the same choices as a request.
  function outside(start, end, flip) {
    const sign = Math.sign(end.cx - start.cx);
    const from = start.cx + sign * Math.max(...xs);
    const to = end.cx + sign * end.width / 2;
    const source = scene.frames.find(f => f.wraps.includes(start.id)) ?? start;
    const target = scene.frames.find(f => f.wraps.includes(end.id)) ?? end;
    const x = sign > 0 ? target.x + target.width + outerGap : target.x - outerGap;
    const above = start.cy < end.cy;
    const port = above ? start.y : start.y + start.height;
    const y = start.rank === 0 ? scene.outerLane.top
      : above ? source.y - outerGap : source.y + source.height + outerGap;
    if (x < 12 || x > scene.right || y < 12) return;
    const points = [[from, port], [from, y], [x, y], [x, end.cy], [to, end.cy]];
    offer(flip ? points.reverse() : points);
  }
  if (canBypass && (rankGap === 1 || (rankGap === 2 && scene.frames.some(f =>
    f.y > Math.min(a.cy, b.cy) && f.y + f.height < Math.max(a.cy, b.cy))))) {
    outside(a, b, false);
    outside(b, a, true);
  }
  // An edge across two busy entrances can go around one adjacent caller
  // and enter the service from the outside. Prefer a short direct approach
  // on adjacent tiers, but a skip over a tier already needs a detour.
  if (scene.outerLane && a.rank === 0 && (b.rank === 1 || b.rank === 2) && dx && !shared.length) {
    const { left, right, top: y } = scene.outerLane;
    const start = a.cx + dx * Math.max(...xs);
    // A shared service can take a direct approach from above the
    // intervening caller without sending the edge around the whole frame.
    if (b.rank === 1 && !pinned && !scene.frames.some(f => f.wraps.includes(a.id))
        && scene.peers.get(b.id).some(p => p.rank === 0 && (p.cx - a.cx) * (p.cx - b.cx) < 0)) {
      offer([[start, a.y], [start, y], [b.cx, y], [b.cx, b.y]]);
    }
    const side = b.cx + dx * b.width / 2;
    const x = dx < 0 ? left : right;
    if (Math.abs(a.cx - b.cx) <= 2 * a.width && x >= 12 && x <= scene.right && Math.abs(side - x) < b.width / 2) {
      offer([[start, a.y], [start, y], [x, y], [x, b.cy], [side, b.cy]], b.rank === 1 ? crossingCost : 0);
    }
  }
  // Allow a bypass around an intervening rank.
  if (rankGap >= 2) {
    // A busy diagonal may need one track beyond an outside peer.
    // Aligned endpoints can bypass the intervening card in their own
    // column's side lanes, without encircling the peer.
    if (dx && shared.length && !pinned) {
      const peer = scene.peers.get(b.id).find(p => (p.cx - b.cx) * dx > 0
        && (p.cy - a.cy) * (p.cy - b.cy) < 0 && !shared.some(f => f.wraps.includes(p.id)));
      if (peer) {
        const x = peer.cx + dx * (peer.width / 2 + outerGap);
        const start = a.cy - dy * a.height / 2;
        const y = dy > 0 ? Math.min(...shared.map(f => f.y)) - outerGap
          : Math.max(...shared.map(f => f.y + f.height)) + outerGap;
        if (x >= 12 && y >= 12) for (const off of faces) {
          const to = [b.cx + dx * b.width / 2, b.cy + off];
          offer([[a.cx, start], [a.cx, y], [x, y], [x, to[1]], to]);
        }
      }
    }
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

function clearsFrameWalls({ segments }, edge, { frames, bypassClearance, grid }) {
  return frames.every(frame => {
    const from = frame.wraps.includes(edge.from), to = frame.wraps.includes(edge.to);
    if (from && to && !grid) return true;
    return segments.every(s => {
      if (s.vertical ? s.bottom <= frame.y || s.top >= frame.y + frame.height
          : s.right <= frame.x || s.left >= frame.x + frame.width) return true;
      const inset = s.vertical ? Math.min(s.left - frame.x, frame.x + frame.width - s.left)
        : Math.min(s.top - frame.y, frame.y + frame.height - s.top);
      // Only an endpoint can enter this frame. Its approach must be
      // clearly inside or outside, never along the edge of the wall.
      return inset <= -bypassClearance || ((from || to) && inset >= BYPASS_CLEARANCE);
    });
  });
}

export function routeLayers({ boxes, rows, stations, outerLane, grid }, edges, frames) {
  const peers = new Map([...boxes.keys()].map(id => [id, []]));
  for (const { from, to } of edges) {
    peers.get(from).push(boxes.get(to));
    peers.get(to).push(boxes.get(from));
  }
  // Two edges cannot leave through the same port. A shorter neighbor
  // may introduce extra side ports.
  // Leave overloaded tiers to the bank router before searching for paths.
  for (const [id, neighbors] of peers) {
    const box = boxes.get(id);
    const sides = new Set(neighbors.flatMap(peer => verticalPorts(box, peer)));
    if (neighbors.length > 2 * (horizontalPorts(box, 1).length + sides.size)) return;
  }
  const obstacleState = obstacles(boxes, frames, grid);
  const scene = {
    ...obstacleState,
    minLeft: Math.max(0, Math.min(12, ...obstacleState.cards.map(c => c.left))),
    minTop: Math.max(0, Math.min(12, ...obstacleState.cards.map(c => c.top))),
    grid,
    bypassClearance: grid ? OUTLINE_RUN_GAP + 1 : BYPASS_CLEARANCE,
    peers,
    xTracks: axisTracks(boxes.values(), false, grid),
    yTracks: axisTracks(rows, true, grid),
  };
  if (outerLane) {
    scene.outerLane = {
      left: Math.min(...scene.frames.map(f => f.x)) - outerGap,
      right: Math.max(...scene.frames.map(f => f.x + f.width)) + outerGap,
      top: Math.min(...rows.map(r => r.y), ...scene.frames.map(f => f.y)) - outerGap,
    };
  }
  const plan = [];
  for (const edge of edges) {
    const a = boxes.get(edge.from), b = boxes.get(edge.to);
    const span = Math.abs(b.cx - a.cx) - a.width;
    const narrow = span < 142;
    const label = stations?.get(edge) ?? labelStation(edge, !narrow && span < 204 ? span : 0);
    // Even a wide gutter can lose both side slots to the frame rims.
    // Reserve aligned request and reply captions on their own shafts.
    const tightRow = a.cy === b.cy && (grid || narrow || frames.some(f => f.wraps.includes(a.id) !== f.wraps.includes(b.id)));
    const paired = (a.cx === b.cx || tightRow) && hasReplyCaption(edge, edges);
    const options = routes(a, b, label, scene, edge, paired);
    if (!options.length) return;
    plan.push({ edge, label, paired, routes: options });
  }
  if (!assignRoutes(plan, peers)) return;
  // Removing alternatives changes hub priority. Preserve a clear assignment
  // and only reallocate ports if an actual bypass borrows a frame's inset.
  if (scene.frames.length && plan.some(p => !clearsFrameWalls(p.choice, p.edge, scene))) {
    for (const item of plan) {
      item.choice = null;
      item.routes = item.routes.filter(r => clearsFrameWalls(r, item.edge, scene));
      if (!item.routes.length) return;
    }
    if (!assignRoutes(plan, peers)) return;
  }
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
