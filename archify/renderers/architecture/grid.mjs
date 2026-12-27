/** Grid placement for architecture IR. This module is also part of the browser-safe core. */

import { gridBoundaryInsets, gridCardSize, gridMargin, gridTopMargin, gridStation, gridStationGaps, maxGapX } from './grid-metrics.mjs';

const defaultGridCellWidth = 130;

export const DEFAULT_GRID = {
  mode: 'grid',
  origin: [gridMargin, 80],
  cols: 4,
  gapX: 30,
  gapY: 40,
  cellW: defaultGridCellWidth,
  cellH: 64,
};

function inferGridCols(components) {
  let maxCol = -1;
  for (const c of components ?? []) {
    if (hasGridCell(c)) maxCol = Math.max(maxCol, c.col);
  }
  return Math.min(12, Math.max(DEFAULT_GRID.cols, maxCol + 1));
}

export function gridLayout(arch) {
  return planGrid(arch).grid;
}

export function hasGridCell(c) {
  return !c.pos && Number.isInteger(c.row) && Number.isInteger(c.col);
}

export function usesAdaptiveGrid(arch) {
  return arch.layout?.mode === 'grid'
    && ['cellW', 'cellH', 'gapX', 'gapY'].some(key => arch.layout[key] === undefined)
    && arch.components?.some(hasGridCell)
    && !arch.meta?.viewBox
    && !arch.components.some(c => c.pos !== undefined)
    && !arch.connections?.some(e => (Array.isArray(e.via) && e.via.length > 0) || Array.isArray(e.labelAt));
}

// Position helpers and routing use the same track measurements. A pinned
// neighbor depends on the original fixed pitch even on the unspecified axes.
export function planGrid(arch) {
  const raw = arch.layout;
  if (raw?.mode !== 'grid') return { grid: null };
  const cols = raw.cols ?? inferGridCols(arch.components);
  if (!usesAdaptiveGrid(arch)) return { grid: { ...DEFAULT_GRID, ...raw, cols } };
  const gridCells = arch.components.filter(hasGridCell);
  const colCount = new Set(gridCells.map(c => c.col)).size;
  const rowCount = new Set(gridCells.map(c => c.row)).size;
  const dense = colCount >= 5;
  const fourCol = colCount === 4;
  const compactRows = rowCount >= 4;
  const entries = gridCells.map(c => [c, c.size ?? gridCardSize(c, { dense, fourCol, compactRows })]);
  const hasRichRows = entries.some(([, [, h]]) => h >= 72);
  const cells = new Map(entries.map(([c]) => [c.id, c]));
  const stations = new Map();
  for (const edge of arch.connections ?? []) {
    const a = cells.get(edge.from), b = cells.get(edge.to);
    if (edge.label && a && b) stations.set(edge, gridStation(edge, a.row === b.row && Math.abs(a.col - b.col) === 1));
  }
  const labeled = new Set([...stations.keys()].map(edge => `${edge.from}>${edge.to}`));
  const grid = { ...raw, cols, origin: [...(raw.origin ?? DEFAULT_GRID.origin)] };
  const frames = (arch.boundaries ?? []).map(frame => ({
    members: frame.wraps.map(id => cells.get(id)).filter(Boolean),
    inset: gridBoundaryInsets(frame.pad),
  }));
  function tracks(axis, key, cell, gap, breathingRoom) {
    // Rows may be sparse. Do not allocate or iterate to a user-supplied row number.
    const indices = [...new Set(entries.map(([c]) => c[key]))].sort((a, b) => a - b);
    const result = Object.fromEntries(indices.map(i => [i, { size: 0, gap: breathingRoom }]));
    for (const [c, size] of entries) {
      result[c[key]].size = raw[cell] ?? Math.max(result[c[key]].size, size[axis]);
    }
    const beforeInsets = new Map();
    const afterInsets = new Map();
    for (const { members, inset } of frames) {
      if (!members.length) continue;
      let first = Infinity;
      let last = -Infinity;
      for (const c of members) {
        const value = c[key];
        if (value < first) first = value;
        if (value > last) last = value;
      }
      const before = axis ? inset.top : inset.side, after = axis ? inset.bottom : inset.side;
      beforeInsets.set(first - 1, Math.max(beforeInsets.get(first - 1) ?? 0, before));
      afterInsets.set(last, Math.max(afterInsets.get(last) ?? 0, after));
    }
    for (const [edge, label] of stations) {
      const a = cells.get(edge.from), b = cells.get(edge.to);
      const low = Math.min(a[key], b[key]), high = Math.max(a[key], b[key]);
      // A request and reply also need room across the corridor. Widen
      // the common column or raise the common row to fit the two pills.
      const paired = a !== b && labeled.has(`${edge.to}>${edge.from}`);
      if (low === high && raw[cell] === undefined && paired) {
        const span = axis
          ? 2 * label.height + gridStationGaps.border
          : 2 * (label.width + gridStationGaps.border);
        result[low].size = Math.max(result[low].size, span);
      }
      // A bypass has the entire span for its caption. Only adjacent
      // tracks need to fit a pill in a single gutter.
      if (high !== low + 1 || (!axis && a.row !== b.row)) continue;
      const room = axis ? label.height + 2 * (gridStationGaps.verticalTip + (paired ? gridStationGaps.border : 0))
        : Math.min(maxGapX, label.width + 2 * gridStationGaps.tip);
      result[low].gap = Math.max(result[low].gap, room);
    }
    if (raw[cell] === undefined && indices.length > 1) {
      // Harmonize near-equal rich columns and non-tag rows so cards align into
      // crisp, uniform tracks without inflating narrow label-only or tagged tracks.
      const richFloor = axis ? 66 : 200;
      const cap = axis ? 84 : (indices.length >= 5 ? 228 : (fourCol ? 228 : 252));
      const tolerance = axis ? 14 : 18;
      const taggedRow = axis ? new Set(entries.filter(([c]) => c.tag).map(([c]) => c.row)) : null;
      const eligible = indices.filter(i => (!taggedRow || !taggedRow.has(i)) && result[i].size >= richFloor && result[i].size <= cap);
      if (eligible.length > 1) {
        const target = Math.max(...eligible.map(i => result[i].size));
        for (const i of eligible) {
          if (result[i].size < target && target - result[i].size <= tolerance) {
            result[i].size = target;
          }
        }
      }
    }
    if (!raw.origin && !arch.meta?.viewBox && entries.length === arch.components.length) {
      const topInset = beforeInsets.get(-1) ?? 0;
      // Framed row-0 grids keep top margin for above-frame bypasses;
      // 3-row grids keep airy top margin; 4-col framed grids trim outer X margin
      // so the full diagram renders at ~100% 1:1 scale inside 1440x900.
      const baseMargin = axis
        ? (topInset ? 38 : (compactRows ? gridTopMargin : 28))
        : (colCount >= 4 && topInset ? 22 : gridMargin);
      grid.origin[axis] = baseMargin + topInset;
    }
    const cellPitchBuffer = raw[cell] === undefined && raw[gap] !== undefined
      ? DEFAULT_GRID[cell] - (axis ? 60 : 120)
      : 0;
    let offset = grid.origin[axis], next = 0;
    for (const i of indices) {
      const track = result[i];
      track.start = offset + (i - next) * ((raw[cell] ?? DEFAULT_GRID[cell]) + (raw[gap] ?? breathingRoom));
      const beforeRim = beforeInsets.get(i);
      const afterRim = afterInsets.get(i);
      const rim = beforeRim === undefined && afterRim === undefined
        ? undefined
        : (beforeRim ?? 0) + (afterRim ?? 0);
      const minRim = axis ? 28 : (colCount >= 4 ? 18 : 30);
      track.gap = raw[gap] !== undefined
        ? raw[gap] + cellPitchBuffer
        : track.gap + (rim === undefined ? 0 : Math.max(minRim, rim));
      offset = track.start + track.size + track.gap;
      next = i + 1;
    }
    return result;
  }
  grid.columns = tracks(0, 'col', 'cellW', 'gapX', fourCol ? 74 : (colCount >= 5 ? 82 : 90));
  grid.rows = tracks(1, 'row', 'cellH', 'gapY', compactRows ? 70 : (hasRichRows ? 104 : 74));
  return { grid, stations };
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
    if (c.col >= grid.cols) {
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
