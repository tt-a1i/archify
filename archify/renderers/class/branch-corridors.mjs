import { anchor, properSegmentIntersection, segmentIntersectsRect } from '../shared/geometry.mjs';
import { closeParallelRuns, portLaneLimits, routeLength } from '../architecture/routing-geometry.mjs';

// Two independent branches can share a first segment or cross even when
// they share a type. Try a straight segment, one elbow or a two-turn lane;
// keeping the old ports would leave the coincident first segment in place.
export function* branchCorridors({ from, to, before, peers, boxes, canvas, spacing, clearance }) {
  const candidates = [];
  const occupied = id => peers.flatMap(({ relation, points }) =>
    relation.from === id ? [points[0]] : relation.to === id ? [points.at(-1)] : []);
  const ports = new Map([[from, occupied(from.id)], [to, occupied(to.id)]]);
  const free = (box, point) => ports.get(box).every(other =>
    Math.hypot(other[0] - point[0], other[1] - point[1]) >= clearance);
  const lengthLimit = routeLength(before) * 1.3 + 2 * clearance;
  const add = (points, sides) => {
    const length = routeLength(points);
    if (length <= lengthLimit && length <= 1.6 * routeLength([points[0], points.at(-1)])) {
      candidates.push({ points, sides, length });
    }
  };
  const dimensions = [['x', 'width', 'left', 'right'], ['y', 'height', 'top', 'bottom']];
  function sideAt(box, axis, lane) {
    const [position, size, low, high] = dimensions[axis];
    if (lane <= box[position] - clearance) return low;
    if (lane >= box[position] + box[size] + clearance) return high;
    return null;
  }
  function slots(box, axis) {
    const [first, last] = portLaneLimits(box, axis);
    const middle = (first + last) / 2;
    return new Set([middle, first, last, middle - spacing, middle + spacing, middle - 2 * spacing, middle + 2 * spacing,
      first + spacing, last - spacing].filter(value => value >= first && value <= last));
  }
  for (const axis of [0, 1]) {
    const [position, size, low, high] = dimensions[axis];
    const at = (lane, contact) => axis ? [contact, lane] : [lane, contact];
    const starts = slots(from, 1 - axis), finishes = slots(to, 1 - axis);
    const contacts = (box, side, old) => {
      const face = anchor(box, side)[axis];
      const existing = old[axis] === face ? [old[1 - axis]] : [];
      const options = box === from ? starts : finishes;
      return [...new Set([...existing, ...options])].map(value => at(face, value)).filter(point => free(box, point));
    };
    const lanes = new Set([before[1][axis], before.at(-2)[axis]]);
    for (const box of [from, to]) {
      for (const gap of [clearance, clearance + spacing]) {
        lanes.add(box[position] - gap);
        lanes.add(box[position] + box[size] + gap);
      }
    }
    const start = Math.min(from[position] + from[size], to[position] + to[size]);
    const end = Math.max(from[position], to[position]);
    if (start < end) {
      lanes.add((start + end) / 2);
      const [a, b] = portLaneLimits(from, 1 - axis);
      const [c, d] = portLaneLimits(to, 1 - axis);
      const first = Math.max(a, c), last = Math.min(b, d);
      const forward = from[position] < to[position];
      const sides = forward ? { fromSide: high, toSide: low } : { fromSide: low, toSide: high };
      for (const contact of new Set([(first + last) / 2, first, last, ...starts, ...finishes])) {
        if (contact < first || contact > last) continue;
        const points = [at(start, contact), at(end, contact)];
        if (!forward) points.reverse();
        if (free(from, points[0]) && free(to, points[1])) add(points, sides);
      }
    }
    // An elbow can enter the adjacent face before meeting a return. The
    // two ports fix the corner, so no search along the corridor is needed.
    for (const lane of slots(to, axis)) {
      const fromSide = sideAt(from, axis, lane);
      if (!fromSide) continue;
      const face = anchor(from, fromSide)[axis];
      for (const contact of starts) {
        const toSide = sideAt(to, 1 - axis, contact);
        if (!toSide) continue;
        const a = at(face, contact), b = at(lane, anchor(to, toSide)[1 - axis]);
        if (free(from, a) && free(to, b)) add([a, at(lane, contact), b], { fromSide, toSide });
      }
    }
    if (before.length < 4) continue;
    for (const lane of lanes) {
      if (lane < 8 || lane > canvas[axis] - 8) continue;
      const fromSide = sideAt(from, axis, lane), toSide = sideAt(to, axis, lane);
      if (!fromSide || !toSide) continue;
      const ends = contacts(to, toSide, before.at(-1));
      for (const a of contacts(from, fromSide, before[0])) for (const b of ends) {
        if (Math.abs(a[1 - axis] - b[1 - axis]) < clearance) continue;
        add([a, at(lane, a[1 - axis]), at(lane, b[1 - axis]), b], { fromSide, toSide });
      }
    }
  }
  // Reject obvious collisions before invoking the label and marker checks.
  const segments = peers.flatMap(({ points }) => points.slice(1).map((b, i) => [points[i], b]));
  const tight = [];
  for (const candidate of candidates.sort((a, b) => a.points.length - b.points.length || a.length - b.length)) {
    const { points } = candidate;
    if (points.slice(1).some((end, i) => segments.some(([a, b]) => properSegmentIntersection(points[i], end, a, b))
      || boxes.some(box => !(i === 0 && box === from) && !(i === points.length - 2 && box === to)
        && segmentIntersectsRect({ start: points[i], end }, box, 10)))) continue;
    // Prefer open lanes to running parallel against a box or another
    // branch. Keep tighter candidates for a crowded but usable corridor.
    if (peers.some(peer => [...closeParallelRuns(points, peer.points, clearance)].some(run => run.overlap >= 32))
        || points.slice(1).some((end, i) => boxes.some(box => box !== from && box !== to
          && segmentIntersectsRect({ start: points[i], end }, box, clearance)))) tight.push(candidate);
    else yield candidate;
  }
  yield* tight;
}
