import { identifierLines } from '../shared/wrapped-lines.mjs';
import { textUnits } from '../shared/utils.mjs';
import { conservativeHeaderTextWidth } from '../shared/text-fit.mjs';
import { rectsOverlap, segmentRectClearanceWithin } from '../shared/geometry.mjs';
import { changeEdgeLabelExtraWidth } from '../shared/change-marks.mjs';

export const FLOW_LABEL_HEIGHT = 16;
export const FLOW_LABEL_FONT = 10;
export const FLOW_LABEL_PADDING = 6;
export function flowMaskMinimum(height, wrapped, reflow) {
  if (!reflow) return 0;
  return Math.max(height * 2, wrapped ? 80 : 0);
}

export function flowLabelSize(flow, lines = [flow.label], reflow = false, fitCaption = false) {
  const longestLine = Math.max(...lines.map(textUnits), textUnits(flow.classification || ''));
  const height = FLOW_LABEL_HEIGHT + 11 * (lines.length - 1 + Number(Boolean(flow.classification)));
  // Fit the same regular-weight text in both Read and Fine. A change
  // prefix has its own smaller, fixed type and width allowance.
  const required = fitCaption && !flow.change
    ? Math.ceil(Math.max(...lines.map(line => conservativeHeaderTextWidth(line, FLOW_LABEL_FONT))) * 10) / 10 + FLOW_LABEL_PADDING
    : 0;
  const width = Math.max(required, 34, flowMaskMinimum(height, lines.length > 1, reflow), longestLine * 4.9 + 12);
  return {
    width: Math.round((width + changeEdgeLabelExtraWidth(flow)) * 10) / 10,
    height,
  };
}

let wordSegmenter;
export function flowLabelSplits(text, reflow) {
  wordSegmenter ??= new Intl.Segmenter(undefined, { granularity: 'word' });
  const splits = [...wordSegmenter.segment(text)].slice(1)
    .map(({ index }) => [text.slice(0, index), text.slice(index)]);
  if (reflow) {
    for (const count of [2, 3]) {
      const lines = identifierLines(text, Math.ceil(textUnits(text) / count), count);
      if (lines.length > 1 && !splits.some(parts => parts.length === lines.length
          && parts.every((part, i) => part === lines[i]))) splits.push(lines);
    }
  }
  // Both word segmentation and identifier reflow can break at punctuation
  // inside an endpoint. Check every boundary, including a third line.
  const paths = [...text.matchAll(/(?<!\S)\/\S+/gu)];
  if (!paths.length) return splits;
  return splits.filter(lines => {
    let offset = 0;
    return lines.every(line => {
      offset += line.length;
      return !paths.some(path => path.index < offset && offset < path.index + path[0].length);
    });
  });
}

// Keep identifiers and path prefixes intact when borrowing a second
// line. Preserve every character, including the space at a word break.
export function balancedCaption(flow, reflow, fitCaption) {
  return flowLabelSplits(flow.label, reflow)
    .filter(([a, b, extra]) => !extra && a + b === flow.label && a.trim() && b.trim()
      && !a.endsWith('/') && !(b.startsWith('/') && /\S$/u.test(a))
      && !/^[、，,.:;。：；！？)）]/u.test(b.trimStart()))
    .map(lines => ({ lines, ...flowLabelSize(flow, lines, reflow, fitCaption) }))
    .sort((a, b) => a.width - b.width)[0];
}

// A last capacity repair after routing: two complete text rows can fit beside
// a short arrow where one wide row cannot. Never move a route or a valid label.
export function wrapBlockedFlowLabels({ labels, routes, components, titles, viewBox, placementBottom }) {
  const placed = [...labels];
  const segments = routes.flatMap(route => route.points.slice(1).map((end, index) => ({
    relationIndex: route.relationIndex, start: route.points[index], end,
  })));
  const inside = rect => rect.x >= 0 && rect.y >= 0
    && rect.x + rect.width <= viewBox[0] && rect.y + rect.height <= placementBottom;
  const masks = (segment, rect) => segmentRectClearanceWithin(segment, rect, 4) + 0.0001 < 4;
  const obstacles = [...components, ...titles];
  for (const [index, label] of placed.entries()) {
    if (['labelAt', 'labelDx', 'labelDy', 'labelSegment'].some(key => label.relation[key] !== undefined)) continue;
    if (inside(label) && !components.some(rect => rectsOverlap(label, rect, -2))
      && !titles.some(rect => rectsOverlap(label, rect))
      && !placed.some((rect, i) => i !== index && rectsOverlap(label, rect))
      && !segments.some(segment => segment.relationIndex !== label.relationIndex && masks(segment, label))) continue;
    const shapes = flowLabelSplits(label.label, label.reflow)
      .map(lines => ({ lines, ...flowLabelSize(label.relation, lines, label.reflow) }))
      .filter(shape => shape.lines.every(line => line.trim()) && shape.width < label.width)
      .sort((a, b) => a.width - b.width).slice(0, 8);
    const blockers = [
      ...obstacles.map(rect => ({ rect, gap: 2 })),
      ...placed.filter((_, i) => i !== index).map(rect => ({ rect, gap: 2 })),
      ...segments.map(segment => ({ rect: {
        x: Math.min(segment.start[0], segment.end[0]), y: Math.min(segment.start[1], segment.end[1]),
        width: Math.abs(segment.end[0] - segment.start[0]), height: Math.abs(segment.end[1] - segment.start[1]),
      }, gap: 4 })),
    ];
    let probes = 0;
    const seen = new Set();
    search: for (const shape of shapes) {
      for (const segment of segments.filter(segment => segment.relationIndex === label.relationIndex)) {
        const [a, b] = [segment.start, segment.end];
        if (Math.abs(a[1] - b[1]) > 0.0001) continue;
        const low = Math.min(a[0], b[0]) + 8, high = Math.max(a[0], b[0]) - shape.width - 8;
        if (high < low) continue;
        const ys = [a[1] - shape.height - 4, a[1] + 4];
        if (label.y > a[1]) ys.reverse();
        for (const y of ys) {
          const positions = [Math.max(low, Math.min(high, label.lx - shape.width / 2)), low, high];
          for (const { rect, gap } of blockers) {
            if (y + shape.height + gap <= rect.y || rect.y + rect.height + gap <= y) continue;
            positions.push(rect.x - gap - shape.width, rect.x + rect.width + gap);
          }
          const xs = [...new Set(positions)].filter(x => x >= low && x <= high)
            .sort((a, b) => Math.abs(a + shape.width / 2 - label.lx) - Math.abs(b + shape.width / 2 - label.lx));
          for (const x of xs) {
            const key = `${x},${y},${shape.width},${shape.height}`;
            if (seen.has(key)) continue;
            seen.add(key);
            if (probes++ >= 64) break search;
            const rect = { ...label, ...shape, x, y, lx: x + shape.width / 2, ly: y + 11 };
            if (!inside(rect) || obstacles.some(other => rectsOverlap(rect, other, 2))
              || placed.some((other, i) => i !== index && rectsOverlap(rect, other, 2))
              || segments.some(segment => masks(segment, rect))) continue;
            placed[index] = rect;
            break search;
          }
        }
      }
    }
  }
  return placed;
}

// The route is fixed at this point. A short perpendicular stem can reach
// a free station even when the label cannot fit along the shaft itself.
export function callOutBlockedFlow(labels, routes, obstacles, viewBox, bottom) {
  const segments = routes.flatMap(({ relation, points }) => points.slice(1).map((end, i) =>
    ({ relation, start: points[i], end })));
  const hits = (segment, box, gap) => segmentRectClearanceWithin(segment, box, gap) + 0.0001 < gap;
  const blocked = labels.filter(label => obstacles.some(node => rectsOverlap(node, label, -2))
    || segments.some(s => s.relation !== label.relation && hits(s, label, 4)));
  if (blocked.length !== 1) return;
  const [label] = blocked;
  const flow = label.relation;
  if (['labelAt', 'labelDx', 'labelDy', 'labelSegment'].some(key => flow[key] !== undefined)) return;
  const fixed = [...obstacles, ...labels.filter(other => other !== label)];
  const shapes = [[flow.label], ...flowLabelSplits(flow.label, label.reflow).slice(0, 6)];
  for (const segment of segments.filter(s => s.relation === flow)) {
    const [x, y] = segment.start, [u, v] = segment.end;
    if (Math.hypot(u - x, v - y) < 32 || (x !== u && y !== v)) continue;
    for (const lines of shapes) {
      const detail = flow.classification ? identifierLines(flow.classification, 16, Math.max(1, 4 - lines.length)) : [];
      const size = flowLabelSize({ ...flow, classification: '' }, lines, label.reflow);
      const height = size.height + detail.length * 11;
      const width = Math.max(size.width, flowMaskMinimum(height, detail.length > 1, label.reflow),
        ...detail.map(line => Math.ceil(textUnits(line) * 4.9 + 12)));
      for (const t of [0.5, 0.33, 0.67]) {
        const mx = x + (u - x) * t, my = y + (v - y) * t;
        for (const gap of [10, -10, 18, -18, 28, -28]) {
          const dx = x === u ? gap : 0, dy = y === v ? gap : 0;
          const stem = { x: Math.min(mx, mx + dx) - 1, y: Math.min(my, my + dy) - 1,
            width: Math.abs(dx) + 2, height: Math.abs(dy) + 2 };
          const lx = mx + dx + Math.sign(dx) * width / 2;
          const top = my + dy + Math.sign(dy) * height / 2 - height / 2;
          const box = { x: lx - width / 2, y: top, width, height };
          if (box.x < 4 || box.x + width > viewBox[0] - 4 || top < 4 || top + height > bottom) continue;
          if (fixed.some(b => rectsOverlap(b, box, 4) || rectsOverlap(b, stem, 4))
              || segments.some(s => hits(s, box, 5) || (s !== segment && hits(s, stem, 4)))) continue;
          return { ...label, ...box, lx, ly: top + 11, lines, detail, leader: [mx, my, mx + dx, my + dy] };
        }
      }
    }
  }
}
