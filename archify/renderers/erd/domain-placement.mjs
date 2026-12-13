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

export function* domainOrders(boxes, minCols, maxCols, maxRows, search) {
  const domains = new Map();
  for (const [index, box] of boxes.entries()) {
    const key = box.tag || index;
    if (!domains.has(key)) domains.set(key, []);
    domains.get(key).push(index);
  }
  const groups = [...domains.values()];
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
