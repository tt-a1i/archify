/** Grid placement for architecture IR. This module is also part of the browser-safe core. */

const defaultGridCellWidth = 130;

export const DEFAULT_GRID = {
  mode: 'grid',
  origin: [40, 80],
  cols: 4,
  gapX: 30,
  gapY: 40,
  cellW: defaultGridCellWidth,
  cellH: 64,
};

function inferGridCols(components) {
  let maxCol = -1;
  for (const c of components ?? []) {
    const hasPos = Array.isArray(c.pos) && c.pos.length === 2;
    if (!hasPos && Number.isInteger(c.row) && Number.isInteger(c.col) && c.col > maxCol) {
      maxCol = c.col;
    }
  }
  return Math.max(DEFAULT_GRID.cols, maxCol + 1);
}

export function gridLayout(arch) {
  const raw = arch.layout;
  if (!raw || raw.mode !== 'grid') return null;
  return { ...DEFAULT_GRID, ...raw, cols: raw.cols ?? inferGridCols(arch.components) };
}

export function hasGridCell(c) {
  return !c.pos && Number.isInteger(c.row) && Number.isInteger(c.col);
}

export function usesAdaptiveGrid(arch) {
  return arch.layout?.mode === 'grid'
    && ['cellW', 'cellH', 'gapX', 'gapY'].some(key => arch.layout[key] === undefined)
    && arch.components?.some(hasGridCell);
}

// Only the compiler has measured captions and card sizes. Keep the public
// fixed-pitch defaults separate from the fields actually supplied by the author.
export function measureGrid(arch, sizedComponents, { stations, stationGaps, margin, frameInsets }) {
  const raw = arch.layout;
  const entries = sizedComponents.filter(([c]) => hasGridCell(c));
  const cells = new Map(entries.map(([c]) => [c.id, c]));
  const labeled = new Set([...stations.keys()].map(edge => `${edge.from}>${edge.to}`));
  const grid = { ...raw, cols: raw.cols ?? inferGridCols(arch.components), origin: [...(raw.origin ?? DEFAULT_GRID.origin)] };
  const frames = (arch.boundaries ?? []).map(frame => ({
    members: frame.wraps.map(id => cells.get(id)).filter(Boolean),
    inset: frameInsets(frame.pad),
  }));
  function tracks(axis, key, cell, gap, breathingRoom) {
    // Rows may be sparse. Do not allocate or iterate to a user-supplied row number.
    const indices = [...new Set(entries.map(([c]) => c[key]))].sort((a, b) => a - b);
    const result = Object.fromEntries(indices.map(i => [i, { size: 0, gap: breathingRoom }]));
    for (const [c, size] of entries) {
      result[c[key]].size = raw[cell] ?? Math.max(result[c[key]].size, size[axis]);
    }
    const insets = new Map();
    for (const { members, inset } of frames) {
      if (!members.length) continue;
      const values = members.map(c => c[key]);
      const first = Math.min(...values), last = Math.max(...values);
      const before = axis ? inset.top : inset.side, after = axis ? inset.bottom : inset.side;
      insets.set(first - 1, Math.max(insets.get(first - 1) ?? 0, before));
      insets.set(last, Math.max(insets.get(last) ?? 0, after));
    }
    for (const [edge, label] of stations) {
      const a = cells.get(edge.from), b = cells.get(edge.to);
      if (!a || !b) continue;
      const low = Math.min(a[key], b[key]), high = Math.max(a[key], b[key]);
      // A request and reply also need room across the corridor. Widen
      // the common column or raise the common row to fit the two pills.
      if (low === high && raw[cell] === undefined && a !== b && labeled.has(`${edge.to}>${edge.from}`)) {
        const span = 2 * ((axis ? label.height : label.width) + stationGaps.border);
        result[low].size = Math.max(result[low].size, span);
      }
      const room = axis ? label.height + 2 * stationGaps.verticalTip : label.width + 2 * stationGaps.tip;
      for (const i of indices) {
        if (low <= i && i < high) result[i].gap = Math.max(result[i].gap, room);
      }
    }
    if (!raw.origin && !arch.meta?.viewBox && cells.size === sizedComponents.length) {
      grid.origin[axis] = margin + (insets.get(-1) ?? 0);
    }
    let offset = grid.origin[axis], next = 0;
    for (const i of indices) {
      const track = result[i];
      track.start = offset + (i - next) * ((raw[cell] ?? DEFAULT_GRID[cell]) + (raw[gap] ?? breathingRoom));
      const rim = insets.get(i);
      track.gap = raw[gap] ?? track.gap + (rim === undefined ? 0 : Math.max(36, rim));
      offset = track.start + track.size + track.gap;
      next = i + 1;
    }
    for (const [c, size] of entries) {
      if (!c.size && raw[cell] === undefined) size[axis] = result[c[key]].size;
    }
    return result;
  }
  grid.columns = tracks(0, 'col', 'cellW', 'gapX', 100);
  grid.rows = tracks(1, 'row', 'cellH', 'gapY', 84);
  return grid;
}

export function resolveComponentPos(component, grid) {
  if (Array.isArray(component.pos) && component.pos.length === 2) {
    return component.pos;
  }
  if (!grid) return [NaN, NaN];
  if (!Number.isInteger(component.row) || !Number.isInteger(component.col)) {
    return [NaN, NaN];
  }
  if (grid.columns) {
    const column = grid.columns[component.col], row = grid.rows[component.row];
    if (!column || !row) return [NaN, NaN];
    // Smaller authored boxes keep their size and share the same center
    // line as their neighbors. Explicit pitches retain top-left alignment.
    const [width, height] = component.size ?? [component.width ?? column.size, component.height ?? row.size];
    return [
      column.start + (grid.cellW === undefined ? (column.size - width) / 2 : 0),
      row.start + (grid.cellH === undefined ? (row.size - height) / 2 : 0),
    ];
  }
  const [ox, oy] = grid.origin;
  const stepX = grid.cellW + grid.gapX;
  const stepY = grid.cellH + grid.gapY;
  return [ox + component.col * stepX, oy + component.row * stepY];
}

export function validateGridPlacement(arch, grid, problems) {
  if (!grid) return;
  if (arch.layout !== undefined && arch.layout.mode !== 'grid') {
    problems.push('layout.mode must be "grid" when layout is set (free placement omits layout entirely).');
    return;
  }
  const seen = new Map();
  for (const c of arch.components ?? []) {
    const hasPos = Array.isArray(c.pos) && c.pos.length === 2;
    const hasCell = Number.isInteger(c.row) && Number.isInteger(c.col);
    if (hasPos) continue; // pos wins; row/col are optional hints only
    if (!hasCell) {
      problems.push(`Component "${c.id}" needs pos [x,y] or grid row/col when layout.mode is "grid".`);
      continue;
    }
    if (c.row < 0 || c.col < 0) {
      problems.push(`Component "${c.id}" row/col must be non-negative integers.`);
      continue;
    }
    if (arch.layout?.cols !== undefined && c.col >= grid.cols) {
      problems.push(`Component "${c.id}" col ${c.col} exceeds layout.cols ${grid.cols} (valid: 0..${grid.cols - 1}).`);
    }
    const key = `${c.row},${c.col}`;
    if (seen.has(key)) {
      problems.push(`Components "${seen.get(key)}" and "${c.id}" share grid cell row ${c.row} col ${c.col}.`);
    } else {
      seen.set(key, c.id);
    }
  }
}
