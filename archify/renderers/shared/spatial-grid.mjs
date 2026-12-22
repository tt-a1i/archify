/** Uniform spatial grid for "which items can this box reach" queries (#8). */

// A cell box wider than this is not worth walking: the query returns every
// inserted item instead, which stays a superset of what the box reaches.
const DEFAULT_MAX_CELLS = 4096;

// Index a drawing once. The caller still measures each nearby segment exactly.
export function indexSegments(segments) {
  const grid = createSpatialGrid(120);
  for (const segment of segments) {
    const { start: [x1, y1], end: [x2, y2] } = segment;
    grid.insert({
      minX: Math.min(x1, x2), maxX: Math.max(x1, x2),
      minY: Math.min(y1, y2), maxY: Math.max(y1, y2),
    }, segment);
  }
  return grid;
}

export function createSpatialGrid(cellSize, { maxCells = DEFAULT_MAX_CELLS } = {}) {
  const buckets = new Map();
  const items = [];
  const itemIds = new Map();
  let seenStamp = new Int32Array(64);
  let stamp = 0;
  // Items whose own box cannot be walked are candidates for every query.
  const overflow = [];
  const rangeOf = (box) => ({
    x0: Math.floor(box.minX / cellSize), x1: Math.floor(box.maxX / cellSize),
    y0: Math.floor(box.minY / cellSize), y1: Math.floor(box.maxY / cellSize),
  });
  // Finite coordinates can still land outside the safe-integer range, where
  // incrementing an index no longer advances it; and a legal coordinate can
  // name more cells than the grid is worth. Both cases stay out of the buckets
  // and are answered by the item list, so they never hang or allocate.
  const walkable = (range) => Number.isSafeInteger(range.x0) && Number.isSafeInteger(range.x1)
    && Number.isSafeInteger(range.y0) && Number.isSafeInteger(range.y1)
    && (range.x1 - range.x0 + 1) * (range.y1 - range.y0 + 1) <= maxCells;

  return {
    insert(box, item) {
      items.push(item);
      let id = itemIds.get(item);
      if (id === undefined) {
        id = itemIds.size;
        itemIds.set(item, id);
        if (id >= seenStamp.length) {
          const grown = new Int32Array(seenStamp.length * 2);
          grown.set(seenStamp);
          seenStamp = grown;
        }
      }
      const entry = { id, item };
      const range = rangeOf(box);
      if (!walkable(range)) {
        overflow.push(entry);
        return;
      }
      if (range.y0 > range.y1) return;
      for (let x = range.x0; x <= range.x1; x += 1) {
        let column = buckets.get(x);
        if (!column) { column = new Map(); buckets.set(x, column); }
        for (let y = range.y0; y <= range.y1; y += 1) {
          let bucket = column.get(y);
          if (!bucket) { bucket = []; column.set(y, bucket); }
          bucket.push(entry);
        }
      }
    },
    query(box) {
      const range = rangeOf(box);
      if (!walkable(range)) return items.slice();
      stamp += 1;
      if (stamp === 0x7fffffff) {
        seenStamp.fill(0);
        stamp = 1;
      }
      const found = [];
      for (let x = range.x0; x <= range.x1; x += 1) {
        const column = buckets.get(x);
        if (!column) continue;
        for (let y = range.y0; y <= range.y1; y += 1) {
          const bucket = column.get(y);
          if (!bucket) continue;
          for (let i = 0; i < bucket.length; i += 1) {
            const entry = bucket[i];
            if (seenStamp[entry.id] === stamp) continue;
            seenStamp[entry.id] = stamp;
            found.push(entry.item);
          }
        }
      }
      for (let i = 0; i < overflow.length; i += 1) {
        const entry = overflow[i];
        if (seenStamp[entry.id] === stamp) continue;
        seenStamp[entry.id] = stamp;
        found.push(entry.item);
      }
      return found;
    },
  };
}
