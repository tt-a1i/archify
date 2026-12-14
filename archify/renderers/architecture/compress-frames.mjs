import {
  DECLARED_WIDE_READER_RATIO, DESKTOP_READER_DIAGRAM_WIDTH,
  MIN_PROJECTED_NODE_TEXT_PX, maxWideReaderCanvasWidth,
} from '../shared/desktop-readability.mjs';
import { minimumArchitectureSourceTextPx } from './architecture-composition.mjs';
import { minimumNodeTextWidth } from '../shared/text-fit.mjs';
import { resolveNodeDrilldowns } from '../shared/svg-semantics.mjs';
import { directRouteInterference } from './frame-row-order.mjs';
import { move } from './structured-subtree-candidates.mjs';
import { gridCost, improveGrid, packGrid } from './banded-frames.mjs';
import { READABLE_FRAME_GAP, horizontalLabelClearance } from './routing-geometry.mjs';

// Keep a frame and anything alongside it in a single horizontal band.
// Shared or nested frames do not form independent rows.
function frameRows(boxes, frames) {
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
      rows.push({ bottom: 0, left: Infinity, right: -Infinity, ids: new Set(), groups: [] });
    }
    const row = rows.at(-1);
    row.left = Math.min(row.left, block.x);
    row.right = Math.max(row.right, block.x + block.width);
    row.bottom = Math.max(row.bottom, block.y + block.height);
    row.groups.push(block.wraps);
    for (const id of block.wraps) row.ids.add(id);
  }
  return rows;
}

// A wide row may be two unrelated frames placed side by side. Turn the
// smaller one into a column beside the stack. Keep all other groups in
// their original vertical order and compare both ends of each row.
export function* stackFrames({ boxes, titles }, connections, components) {
  if (titles.boundaries.length < 4 || titles.boundaries.length > 6) return;
  const rank = new Map(components.map((c, i) => [c.id, i]));
  const frames = titles.boundaries.map(frame => ({
    ...frame, wraps: [...frame.wraps].sort((a, b) => rank.get(a) - rank.get(b)),
  }));
  const rows = frameRows(boxes, frames);
  const shared = rows.filter(row => row.groups.length > 1);
  if (rows.length < 3 || shared.length !== 1 || shared[0].groups.length !== 2
    || titles.boundaries.length !== rows.length + 1) return;
  const [column, main] = [...shared[0].groups].sort((a, b) => a.length - b.length);
  const stack = rows.map(row => row === shared[0] ? main : row.groups[0]);
  const width = Math.max(...stack.map(group => group.length));
  if (width > 6 || column.length > stack.length || column.length < 2) return;
  const top = Math.min(rows.indexOf(shared[0]), rows.length - column.length);
  const beside = y => y >= top && y < top + column.length;
  if (stack.some((group, y) => beside(y) && group.length >= width)) return;

  const compact = new Map();
  for (const [id, box] of boxes) {
    if (box.size || box.tag || box.change || box.brand || !box.sublabel || resolveNodeDrilldowns(box).length) {
      compact.set(id, box);
      continue;
    }
    // Use whole-pixel centers for facing ports. Budget two full text lines
    // and measure the actual phrase breaks when checking the final scene.
    const target = Math.max(160, minimumNodeTextWidth(box.label, 11) + 44,
      minimumNodeTextWidth(box.sublabel, 9.5) / 2 + 12);
    compact.set(id, { ...box, width: Math.min(box.width, 4 * Math.ceil(target / 4)), height: 74, wrapContext: true });
  }
  const groups = frames.map(frame => frame.wraps);
  const variants = [];
  for (const right of [false, true]) {
    for (const align of [0.5, 0, 1]) {
      const cells = new Map();
      column.forEach((id, i) => cells.set(id, { id, x: right ? width - 1 : 0, y: top + i }));
      stack.forEach((group, y) => {
        const slack = width - group.length - Number(beside(y));
        const left = Number(beside(y) && !right) + Math.round(slack * align);
        group.forEach((id, i) => cells.set(id, { id, x: left + i, y }));
      });
      const bands = groups.map(group => group.map(id => cells.get(id)));
      const edges = connections.map(c => [cells.get(c.from), cells.get(c.to)]);
      const all = [...cells.values()];
      let best;
      // There are no holes in these rows. A permutation of n members
      // needs at most n - 1 exchanges, so cap the search at one such pass.
      for (const score of improveGrid(bands, () => gridCost(all, edges), boxes.size - groups.length)) {
        if (!best || score < best.score) best = { score, positions: new Map(all.map(c => [c.id, { ...c }])) };
      }
      if (best) variants.push(best);
    }
  }
  const gap = Math.min(14 * READABLE_FRAME_GAP, Math.max(96, ...connections.map(horizontalLabelClearance)));
  for (const { positions } of variants.sort((a, b) => a.score - b.score)) {
    yield { moved: packGrid(compact, positions, gap, 10 * READABLE_FRAME_GAP) };
  }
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
  const rows = frameRows(boxes, scene.titles.boundaries);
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
