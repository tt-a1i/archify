import { rectsOverlap } from '../shared/geometry.mjs';
import { drawnPathRectClearance } from '../shared/route-crossings.mjs';
import { measureCaption } from './lifecycle-captions.mjs';

// Each leader is perpendicular to a long straight segment. Protect both
// its narrow stem and its caption, then recheck the entire routed scene.
export function leaderCaptions(geometry, states, paths, captions, isClear) {
  const placed = new Map(geometry.placedLabels);
  const leaders = [];
  const measured = new Map();
  for (const edge of geometry.unplacedLabels) placed.delete(edge);
  for (const edge of geometry.unplacedLabels) {
    const caption = measureCaption(edge, 192, true, 12);
    measured.set(edge, caption);
    const { width, height } = caption;
    const { points } = geometry.routes.get(edge);
    search: for (let i = 1; i < points.length; i++) {
      const [x, y] = points[i - 1], [u, v] = points[i];
      if (Math.hypot(u - x, v - y) < 40 || (x !== u && y !== v)) continue;
      for (const fraction of [0.5, 0.33, 0.67]) {
        if (Math.min(fraction, 1 - fraction) * Math.hypot(u - x, v - y) < 18) continue;
        const mx = x + (u - x) * fraction, my = y + (v - y) * fraction;
        for (const gap of [16, -16, 32, -32, 48, -48, 64, -64]) {
          const dx = x === u ? gap : 0, dy = y === v ? gap : 0;
          const cx = mx + dx + Math.sign(dx) * width / 2, cy = my + dy + Math.sign(dy) * height / 2;
          const stem = { x: Math.min(mx, mx + dx) - 1, y: Math.min(my, my + dy) - 1,
            width: Math.abs(dx) + 2, height: Math.abs(dy) + 2 };
          const box = { x: cx - width / 2, y: cy - height / 2, width, height, cx, cy,
            leader: `x1="${mx}" y1="${my}" x2="${mx + dx}" y2="${my + dy}"` };
          if ([...placed.values(), ...states.values(), ...leaders, ...geometry.frames].some(b => rectsOverlap(b, stem, 4))
              || leaders.some(b => rectsOverlap(b, box, 4))
              || [...paths].some(([other, ink]) => other !== edge && drawnPathRectClearance(ink.path, stem, 4) < 4)) continue;
          placed.set(edge, box);
          if (isClear({ ...geometry, placedLabels: placed })) {
            leaders.push(stem);
            break search;
          }
          placed.delete(edge);
        }
      }
    }
    if (!placed.has(edge)) break;
  }
  if (leaders.length !== geometry.unplacedLabels.length) return;
  for (const [edge, caption] of measured) captions.set(edge, caption);
  return { ...geometry, placedLabels: placed, unplacedLabels: [], degradationRung: 2 };
}
