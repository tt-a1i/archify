// Normalize only complete traces. Keep nanosecond subtraction exact before
// converting relative offsets to the native microsecond scale.
function nanos(value) {
  if (!/^\d+$/.test(value) || (typeof value === 'number' && !Number.isSafeInteger(value))) {
    throw new Error('Expected decimal nanosecond timestamps as strings.');
  }
  return BigInt(value);
}

function otlp(trace) {
  const rows = [];
  for (const [r, resource] of trace.resourceSpans.entries()) {
    const service = resource.resource?.attributes?.find(a => a.key === 'service.name')?.value?.stringValue;
    for (const [s, scope] of resource.scopeSpans.entries()) {
      for (const [i, span] of scope.spans.entries()) {
        const code = span.status?.code ?? 0;
        const status = ({ 1: 'ok', 2: 'error', STATUS_CODE_OK: 'ok', STATUS_CODE_ERROR: 'error' })[code];
        if (!status && ![0, 'STATUS_CODE_UNSET'].includes(code)) throw new Error('Unknown OTLP status.');
        rows.push({ id: span.spanId, trace: span.traceId, parent: span.parentSpanId || undefined, name: span.name,
          start: nanos(span.startTimeUnixNano), end: nanos(span.endTimeUnixNano), service, status,
          detail: span.status?.message || (status ? undefined : 'Status unset'),
          pointer: '/resourceSpans/' + r + '/scopeSpans/' + s + '/spans/' + i });
      }
    }
  }
  const origin = rows.reduce((min, row) => row.start < min ? row.start : min, rows[0]?.start);
  for (const row of rows) {
    row.start = Number(row.start - origin) / 1000;
    row.end = Number(row.end - origin) / 1000;
  }
  return rows;
}

function exportedTrace(trace) {
  return trace.data.flatMap((batch, i) => batch.spans.map((span, j) => {
    const parents = (span.references || []).filter(ref => ref.refType === 'CHILD_OF');
    if (parents.length > 1) throw new Error('Multiple span parents require review.');
    const tags = new Map((span.tags || []).map(tag => [tag.key, tag.value]));
    const code = tags.get('otel.status_code');
    const status = tags.get('error') === true || code === 'ERROR' ? 'error' : code === 'OK' ? 'ok' : undefined;
    return { id: span.spanID, trace: span.traceID, parent: parents[0]?.spanID ?? span.parentSpanID,
      name: span.operationName, start: span.startTime, duration: span.duration, status,
      service: batch.processes?.[span.processID]?.serviceName, pointer: '/data/' + i + '/spans/' + j };
  }));
}

export function spanStatus(value, path, pointer, gaps) {
  if (value == null) return;
  const status = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (status === 'canceled') return 'cancelled';
  if (['ok', 'error', 'cancelled', 'incomplete'].includes(status)) return status;
  gaps.push(path + '#' + pointer + ' unsupported span status ' + JSON.stringify(value).slice(0, 80));
}

export function traceInventory(sources, add, gaps) {
  const matches = [];
  for (const source of sources) {
    let trace;
    try { trace = JSON.parse(source.text); } catch { continue; }
    let jaeger = false, rows, unit = 'us', evidence = 'measured';
    if (Array.isArray(trace?.resourceSpans)) rows = otlp(trace);
    else if (Array.isArray(trace?.data) && trace.data.some(b => Array.isArray(b?.spans))) {
      rows = exportedTrace(trace);
      jaeger = true;
    } else if (Array.isArray(trace?.spans) && ['us', 'ms', 's'].includes(trace.unit)) {
      unit = trace.unit;
      evidence = trace.evidence === 'measured' ? 'measured' : 'illustrative';
      rows = trace.spans.map((span, i) => ({ ...span, pointer: '/spans/' + i }));
    }
    if (rows?.length) matches.push({ source, rows, unit, evidence, jaeger });
  }
  if (matches.length !== 1) return null;
  const [{ source, rows, unit, evidence, jaeger }] = matches;
  const ids = new Map(rows.map((row, i) => [row.id, 'I' + (i + 1)]));
  if (ids.size !== rows.length || new Set(rows.map(row => row.trace)).size !== 1) return null;
  const origin = jaeger ? rows.reduce((min, row) => Math.min(min, row.start), Infinity) : 0;
  for (const { id, name, start, end, duration, parent, status: rawStatus, service, detail, pointer } of rows) {
    if (!id || !name || !Number.isFinite(start) || Number.isFinite(end) === Number.isFinite(duration)
      || (parent != null && !ids.has(parent))) throw new Error('Incomplete span or missing trace parent.');
    const status = spanStatus(rawStatus, source.path, pointer, gaps);
    const item = { name, start: start - origin, ...(end != null ? { end } : { duration }), ...(parent != null ? { parent: ids.get(parent) } : {}),
      ...(status ? { status } : {}), ...(service ? { service } : {}), ...(detail ? { detail } : {}) };
    add(item, { path: source.path, pointer, text: JSON.stringify({ id, ...item, ...(rawStatus === null ? { status: null } : {}) }) });
  }
  return { source: source.path, unit, evidence };
}
