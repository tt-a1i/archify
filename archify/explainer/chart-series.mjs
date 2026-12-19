const SERIES_EXAMPLE = '@chart type=bar data=latency.csv x=day y=p50,p99 series=bar,line';
const ORIENTATION_EXAMPLE = '@chart type=bar data=latency.csv x=day y=p50 orientation=horizontal';

function reject(code, message, example) {
  return { ok: false, code, message, example };
}

// One plan owns orientation and per-column marks. Callers pass raw author input.
export function chartSeriesPlan({ kind, y, orientation, series }) {
  if (series !== undefined && kind === 'pie') {
    return reject('chart-series', 'A pie chart plots one value column; series= applies to bar and line charts.', SERIES_EXAMPLE);
  }
  if (orientation !== undefined && kind === 'pie') {
    return reject('chart-orientation', 'orientation=horizontal applies to bar and line charts, not pie.', ORIENTATION_EXAMPLE);
  }
  if (series !== undefined) {
    if (!Array.isArray(series) || series.some(item => typeof item !== 'string')) {
      return reject('chart-series', 'Each series= entry must be bar or line.', SERIES_EXAMPLE);
    }
    if (series.some(item => item.trim() === '')) {
      return reject('chart-series', 'series= has an empty entry. Give one bar or line per value column, with no blank items.', SERIES_EXAMPLE);
    }
    if (series.some(item => item !== 'bar' && item !== 'line')) {
      return reject('chart-series', 'Each series= entry must be bar or line.', SERIES_EXAMPLE);
    }
    if (series.length !== y.length) {
      return reject('chart-series', `series= names ${series.length} kind(s) but y= selects ${y.length} column(s); give one kind per value column.`, SERIES_EXAMPLE);
    }
  }
  if (orientation !== undefined && orientation !== 'horizontal') {
    return reject('chart-orientation', 'orientation= is horizontal. Omit it for a vertical chart.', ORIENTATION_EXAMPLE);
  }
  return {
    ok: true,
    horizontal: orientation === 'horizontal',
    kinds: series === undefined ? y.map(() => kind) : series.slice(),
  };
}
