// A domain must fill a rectangle of cells. Pack whole rectangles onto the
// current column heights, leaving any holes outside the labelled blocks.
function pack(groups, cols, maxRows, keep) {
  let partial = [{ heights: Array(cols).fill(0), blocks: [] }];
  for (const members of groups) {
    const next = [];
    for (let width = 1; width <= cols; width++) {
      const height = members.length / width;
      if (!Number.isInteger(height) || height > maxRows) continue;
      for (const { heights, blocks } of partial) {
        for (let col = 0; col + width <= cols; col++) {
          const row = Math.max(...heights.slice(col, col + width));
          if (row + height > maxRows) continue;
          const raised = [...heights];
          raised.fill(row + height, col, col + width);
          const score = Math.max(...raised) * cols + raised.reduce((sum, h) => sum + h, 0);
          next.push({ heights: raised, blocks: [...blocks, { members, row, col, width }], score });
        }
      }
    }
    if (!next.length) return [];
    partial = next.sort((a, b) => a.score - b.score).slice(0, keep);
  }
  return partial.map(({ heights, blocks }) => {
    const order = Array(cols * Math.max(...heights)).fill(-1);
    for (const { members, row, col, width } of blocks) {
      members.forEach((member, i) => {
        order[(row + Math.floor(i / width)) * cols + col + i % width] = member;
      });
    }
    return order;
  });
}

function domainMembers(boxes) {
  const domains = new Map();
  for (const [index, box] of boxes.entries()) {
    const key = box.tag || index;
    if (!domains.has(key)) domains.set(key, []);
    domains.get(key).push(index);
  }
  return [...domains.values()];
}

export function* domainOrders(boxes, minCols, maxCols, maxRows, search) {
  const groups = domainMembers(boxes);
  const largestFirst = [...groups].sort((a, b) => b.length - a.length);
  const orders = search ? [largestFirst, groups, [...largestFirst].reverse()] : [largestFirst];
  for (let cols = minCols; cols <= maxCols; cols++) {
    const seen = new Set();
    for (const sequence of orders) {
      for (const order of pack(sequence, cols, maxRows, search ? 12 : 1)) {
        const key = order.join(',');
        if (seen.has(key)) continue;
        seen.add(key);
        yield { order, cols };
      }
    }
  }
}

// A tall domain need not factor into a whole number of rows. Fold the
// single column into pairs, reserving the full last row for an odd member.
// If no rectangle fit, group by membership before pairing the tables.
export function foldDomains(tables, cells) {
  const ordered = cells
    ? tables.map((_, i) => i).sort((a, b) => cells[a].row - cells[b].row)
    : domainMembers(tables).flat();
  const folded = [];
  let row = 0;
  for (let i = 0; i < ordered.length; row++) {
    const first = ordered[i++];
    const tag = tables[first].tag;
    const pair = tag && tag === tables[ordered[i]]?.tag;
    folded[first] = pair ? { row, col: 0 } : { row, col: 0, span: 2 };
    if (pair) folded[ordered[i++]] = { row, col: 1 };
  }
  return row < tables.length ? folded : null;
}

// Each domain starts below every column it uses. Within a domain, short
// tables can flow upward without pulling a neighbouring column with them.
export function flowDomainTops(tables, grid) {
  const groups = new Map();
  for (const table of [...tables].sort((a, b) => a.row - b.row)) {
    const key = table.tag || table;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(table);
  }
  const tops = new Map(), next = new Map();
  for (const members of groups.values()) {
    const cols = new Set(members.flatMap(t => t.span === 2 ? [0, 1] : [t.col]));
    const bottom = () => Math.max(...[...cols].map(col => next.get(col) ?? grid.origin[1]));
    const start = bottom();
    for (const col of cols) next.set(col, start);
    for (const table of members) {
      const y = table.span === 2 ? bottom() : next.get(table.col);
      tops.set(table.id, y);
      next.set(table.col, y + table.height + grid.gapY);
      if (table.span === 2) next.set(1, next.get(table.col));
    }
    const end = bottom();
    for (const col of cols) next.set(col, end);
  }
  return tops;
}
