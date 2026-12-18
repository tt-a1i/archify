import { properSegmentIntersection, segmentIntersectsRect } from '../shared/geometry.mjs';
import { horizontalLabelClearance } from './routing-geometry.mjs';

export function directRouteInterference(items, edges) {
  const segments = edges.map(({ from, to }) => ({
    from, to,
    start: [from.x + from.width / 2, from.y + from.height / 2],
    end: [to.x + to.width / 2, to.y + to.height / 2],
  }));
  let score = 0;
  for (const [index, segment] of segments.entries()) {
    for (const item of items) {
      if (item !== segment.from && item !== segment.to && segmentIntersectsRect(segment, item)) score++;
    }
    for (let i = 0; i < index; i++) {
      const other = segments[i];
      if (properSegmentIntersection(segment.start, segment.end, other.start, other.end)) score++;
    }
  }
  return score;
}

// Once all frames are placed, both ends of each attachment are known. Sweep
// from the innermost rows to their parents. Exchanges keep the row extent,
// all its gaps and nested membership, even when two cards differ in size.
export function orderFrameRows(groups) {
  const [root] = groups;
  const items = groups.flatMap(group => group.children.filter(child => !child.children));
  const links = groups.flatMap(group => group.edges.map(edge => ({
    from: edge.originalFrom, to: edge.originalTo, clearance: horizontalLabelClearance(edge),
  })));
  // The outer reading direction determines which attachment lanes can
  // trade places, including inside a frame with a different internal flow.
  const axis = root.vertical ? 'x' : 'y';
  const size = root.vertical ? 'width' : 'height';
  const level = item => root.vertical ? item.y + item.height / 2 : item.x + item.width / 2;
  const rows = [];
  for (const group of [...groups].reverse()) {
    const levels = new Map();
    for (const item of group.children) {
      const key = level(item);
      if (!levels.has(key)) levels.set(key, []);
      levels.get(key).push(item);
    }
    for (const row of levels.values()) {
      if (row.length > 1) rows.push(row.sort((a, b) => a[axis] - b[axis]));
    }
  }

  function cost() {
    // Rank cheap center-line proxies only. The caller checks actual
    // strokes, bends, lengths, label clearance and final bounds.
    let total = directRouteInterference(items, links) * 150;
    for (const { from, to } of links) {
      const dx = Math.abs(from.x + from.width / 2 - to.x - to.width / 2);
      const dy = Math.abs(from.y + from.height / 2 - to.y - to.height / 2);
      total += dx + dy;
      if (dx > (from.width + to.width) / 2 && dy > (from.height + to.height) / 2) total += 60;
    }
    return total;
  }
  function shift(item, distance) {
    item[axis] += distance;
    if (item.children) for (const child of item.children) shift(child, distance);
  }
  let best = cost();
  for (let pass = 0; pass < 3; pass++) {
    let changed = false;
    for (const row of rows) {
      const left = row[0][axis];
      const gaps = row.map((item, i) => i ? item[axis] - row[i - 1][axis] - row[i - 1][size] : 0);
      function place(order) {
        let pos = left;
        for (const [index, item] of order.entries()) {
          pos += gaps[index];
          shift(item, pos - item[axis]);
          pos += item[size];
        }
      }
      let winner = row;
      for (let i = 0; i < row.length; i++) {
        for (let j = i + 1; j < row.length; j++) {
          const trial = row.slice();
          [trial[i], trial[j]] = [trial[j], trial[i]];
          place(trial);
          const score = cost();
          if (score < best - 1) {
            best = score;
            winner = trial;
          }
        }
      }
      place(winner);
      if (winner !== row) {
        row.splice(0, row.length, ...winner);
        changed = true;
      }
    }
    if (!changed) break;
  }
  // Now that adjacency is settled, transfer spare room to the matching
  // label. This keeps a facing link from having to leave the row to turn.
  if (axis !== 'x') return;
  for (const row of rows) {
    const gaps = row.map((item, i) => i ? item.x - row[i - 1].x - row[i - 1].width : 0);
    const required = row.map((item, i) => Math.max(0, ...links.filter(link =>
      (link.from === item && link.to === row[i - 1]) || (link.to === item && link.from === row[i - 1]))
      .map(link => link.clearance)));
    for (let i = 1; i < row.length; i++) {
      if (gaps[i] + 0.0001 >= required[i]) continue;
      const spare = gaps.findIndex((gap, j) => gap + 0.0001 >= required[i] && !required[j]);
      if (spare > 0) [gaps[spare], gaps[i]] = [gaps[i], gaps[spare]];
    }
    for (let i = 1; i < row.length; i++) {
      shift(row[i], row[i - 1].x + row[i - 1].width + gaps[i] - row[i].x);
    }
  }
}
