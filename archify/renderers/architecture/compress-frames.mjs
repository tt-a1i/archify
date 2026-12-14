import {
  DECLARED_WIDE_READER_RATIO, DESKTOP_READER_DIAGRAM_WIDTH,
  MIN_PROJECTED_NODE_TEXT_PX, maxWideReaderCanvasWidth,
} from '../shared/desktop-readability.mjs';
import { minimumArchitectureSourceTextPx } from './architecture-composition.mjs';
import { directRouteInterference } from './frame-row-order.mjs';
import { move } from './structured-subtree-candidates.mjs';

// Keep a frame and anything alongside it in a single horizontal band.
// Shared or nested frames do not form independent rows.
function frameRows({ boxes, titles }) {
  const frames = titles.boundaries;
  const members = frames.flatMap(frame => frame.wraps);
  const inside = new Set(members);
  if (inside.size !== members.length || members.some(id => !boxes.has(id))) return [];
  const blocks = [...frames];
  for (const [id, box] of boxes) {
    if (!inside.has(id)) blocks.push({ ...box, wraps: [id] });
  }
  const rows = [];
  for (const block of blocks.sort((a, b) => a.y - b.y)) {
    if (!rows.length || block.y >= rows.at(-1).bottom) {
      rows.push({ bottom: 0, left: Infinity, right: -Infinity, ids: new Set() });
    }
    const row = rows.at(-1);
    row.left = Math.min(row.left, block.x);
    row.right = Math.max(row.right, block.x + block.width);
    row.bottom = Math.max(row.bottom, block.y + block.height);
    for (const id of block.wraps) row.ids.add(id);
  }
  return rows;
}

// Estimate the spacing available between the outermost card centers.
// The cards, margins and fonts keep their sizes. The finished composition
// still needs to pass the actual desktop text and route checks.
function* fitWidth(boxes, width, limit) {
  if (width <= limit) {
    yield { moved: boxes };
    return;
  }
  const centers = [...boxes.values()].map(box => box.cx);
  const span = Math.max(...centers) - Math.min(...centers);
  if (span <= 0) return;
  const ratio = 1 - (width - limit) / span;
  if (ratio < 0.74) return;
  // Leave a little room for the enclosing frames and rounded titles.
  for (const scale of [ratio - 0.01, ratio - 0.04]) {
    yield { moved: new Map([...boxes].map(([id, box]) =>
      [id, move(box, scale * box.cx - box.width / 2, box.y)])) };
  }
}

// A stack of disjoint frames can grow diagonally even when each row
// fits the reader on its own. Slide rows into a common horizontal span.
// Keep vertical ranks and try to line up linked cards across rows.
export function* alignFrameRows(scene, connections) {
  const { boxes, viewBox } = scene;
  const rows = frameRows(scene);
  if (!rows.length || rows.length > 6 || connections.some(({ from, to }) => !boxes.has(from) || !boxes.has(to))) return;
  const font = minimumArchitectureSourceTextPx(scene);
  const limit = width => width / viewBox[1] >= DECLARED_WIDE_READER_RATIO
    ? maxWideReaderCanvasWidth(font) : Math.floor(DESKTOP_READER_DIAGRAM_WIDTH * font / MIN_PROJECTED_NODE_TEXT_PX);
  yield* fitWidth(boxes, viewBox[0], limit(viewBox[0]));
  if (rows.length < 2) return;
  const width = Math.max(...rows.map(row => row.right - row.left));
  const current = Math.max(...rows.map(row => row.right)) - Math.min(...rows.map(row => row.left));
  const alignedWidth = viewBox[0] - current + width;
  const variants = [];
  const seen = new Set();
  function add(moved) {
    const key = [...moved.values()].map(b => Math.round(b.cx)).join(',');
    if (seen.has(key)) return;
    seen.add(key);
    const links = connections.map(({ from, to }) => ({ from: moved.get(from), to: moved.get(to) }));
    // Rank unobstructed approaches first, then horizontal travel and turns.
    // Only the best few rows will be routed and measured in full.
    const score = directRouteInterference([...moved.values()], links) * 800
      + links.reduce((s, { from, to }) => s + Math.abs(from.cx - to.cx)
        + (from.cy !== to.cy && from.cx !== to.cx ? 108 : 0), 0);
    variants.push({ moved, score });
  }

  for (const align of [0.5, 0, 1]) {
    const initial = new Map();
    for (const { left, right, ids } of rows) {
      const shift = align * (width - right + left) - left;
      for (const id of ids) {
        const box = boxes.get(id);
        initial.set(id, move(box, box.x + shift, box.y));
      }
    }
    for (const flip of [false, true]) {
      const moved = new Map(initial);
      for (const { ids } of rows) {
        if (!flip || ids.size !== 2) continue;
        const [a, b] = [...ids];
        const u = initial.get(a), v = initial.get(b);
        if (u.cy !== v.cy) continue;
        moved.set(a, move(u, v.cx - u.width / 2, u.y));
        moved.set(b, move(v, u.cx - v.width / 2, v.y));
      }
      add(moved);
      for (const { left, right, ids } of rows) {
        if (right - left === width) continue;
        const x0 = align * (width - right + left);
        for (const { from, to } of connections) {
          if (ids.has(from) === ids.has(to)) continue;
          const dx = (moved.get(to).cx - moved.get(from).cx) * (ids.has(from) ? 1 : -1);
          if (x0 + dx < -16 || x0 + dx + (right - left) > width + 16) continue;
          const alternative = new Map(moved);
          for (const id of ids) {
            const b = moved.get(id);
            alternative.set(id, move(b, b.x + dx, b.y));
          }
          add(alternative);
        }
      }
    }
  }
  variants.sort((a, b) => a.score - b.score);
  for (const { moved } of variants) yield* fitWidth(moved, alignedWidth, limit(alignedWidth));
}
