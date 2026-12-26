/** Serialize computed layout for dry-run / inspect (#9). */

export function componentBox(c) {
  return {
    id: c.id,
    type: c.type,
    label: c.label,
    x: Math.round(c.x),
    y: Math.round(c.y),
    width: c.width,
    height: c.height,
    ...(Number.isInteger(c.row) ? { row: c.row } : {}),
    ...(Number.isInteger(c.col) ? { col: c.col } : {}),
    ...(Array.isArray(c.pos) ? { pos: c.pos.map(Math.round) } : {}),
  };
}

export function entityBox(e) {
  return {
    id: e.id,
    label: e.label,
    x: Math.round(e.x),
    y: Math.round(e.y),
    width: e.width,
    height: e.height,
    attributes: (Array.isArray(e.attributes) ? e.attributes : []).map((attribute) => attribute.name),
    ...(Number.isInteger(e.row) ? { row: e.row } : {}),
    ...(Number.isInteger(e.col) ? { col: e.col } : {}),
    ...(Array.isArray(e.pos) ? { pos: e.pos.map(Math.round) } : {}),
  };
}

export function boundaryBox(b) {
  return {
    ...(b.id !== undefined ? { id: b.id } : {}),
    kind: b.kind,
    label: b.label,
    x: Math.round(b.x),
    y: Math.round(b.y),
    width: Math.round(b.width),
    height: Math.round(b.height),
    wraps: b.wraps,
  };
}

export function connectionPath(conn, routed, labelAt) {
  return {
    from: conn.from,
    to: conn.to,
    label: conn.label ?? null,
    variant: conn.variant ?? 'default',
    route: conn.route ?? 'auto',
    // These points are repair inputs: rounding a fractional port makes a
    // reused waypoint diagonal relative to the actual endpoint.
    points: routed.points.map(([x, y]) => [x, y]),
    ...(labelAt ? { labelAt: labelAt.map(Math.round) } : {}),
  };
}

function tagAttributes(tag) {
  const values = {};
  for (const match of tag.matchAll(/([a-zA-Z_:][-a-zA-Z0-9_:.]*)="([^"]*)"/g)) values[match[1]] = match[2];
  return values;
}

function decodeEntities(value) {
  return value.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

// Deterministic layout evidence read back from the rendered SVG, for renderers
// whose geometry lives in a render closure rather than a layout model: every
// node reports its shape bounds, every edge the points its route
// publishes for composition checks.
export const LAYOUT_V2_CONTRACT = 'archify-layout/v2';
export const WORKFLOW_LABEL_EDGE_INDEX = Symbol.for('archify.workflowLabelEdgeIndex');

export function normalizeLayoutFormat(value, source = '--layout-format') {
  if (value === 'v1' || value === 'v2') return value;
  throw new Error(`Invalid ${source} value ${JSON.stringify(value)} (expected "v1" or "v2").`);
}

export function parseLayoutFormatArg(argv = []) {
  if (!Array.isArray(argv)) return undefined;
  let resolved;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--layout-format') {
      if (i + 1 >= argv.length) {
        throw new Error('Missing value for --layout-format (expected "v1" or "v2").');
      }
      resolved = normalizeLayoutFormat(argv[i + 1], '--layout-format');
      i += 1;
    } else if (typeof arg === 'string' && arg.startsWith('--layout-format=')) {
      resolved = normalizeLayoutFormat(arg.slice('--layout-format='.length), '--layout-format');
    }
  }
  return resolved;
}

function asFiniteNumber(value) {
  const num = Number(value);
  return Number.isFinite(num) ? num : undefined;
}

function normalizeLabelRect(rect, { anchorOrigin = false } = {}) {
  if (!rect || typeof rect !== 'object') return undefined;
  const x = asFiniteNumber(rect.x);
  const y = asFiniteNumber(rect.y);
  const width = asFiniteNumber(rect.width);
  const height = asFiniteNumber(rect.height);
  if ([x, y, width, height].some((v) => v === undefined)) return undefined;
  if (anchorOrigin) {
    // Workflow receipts publish text-anchor [lx, ly] in x/y rather than top-left box coords.
    // Match workflow-layout.mjs (EDGE_LABEL_ASCENT=10, EDGE_LABEL_HEIGHT=14) and wrapped-lines.mjs.
    return {
      x: x - width / 2,
      y: y - 10 - (height - 14) / 2,
      width,
      height,
      anchor: [x, y],
    };
  }
  const rawAnchor = Array.isArray(rect.anchor)
    ? rect.anchor
    : (Array.isArray(rect.labelAt) ? rect.labelAt : [x + width / 2, y + height / 2]);
  const anchor = [asFiniteNumber(rawAnchor[0]) ?? x + width / 2, asFiniteNumber(rawAnchor[1]) ?? y + height / 2];
  return { x, y, width, height, anchor };
}

function normalizePoints(points) {
  if (!Array.isArray(points)) return [];
  return points
    .filter((pt) => Array.isArray(pt) && pt.length >= 2)
    .map(([x, y]) => [Number(x), Number(y)]);
}

function extractSvgGroups(svg, nodes) {
  const groups = [];
  const rectPattern = /<rect\b([^>]*\bdata-graph-role="structural-frame"[^>]*)>/gi;
  for (const match of svg.matchAll(rectPattern)) {
    const attrs = tagAttributes(match[1]);
    const x = asFiniteNumber(attrs.x);
    const y = asFiniteNumber(attrs.y);
    const width = asFiniteNumber(attrs.width);
    const height = asFiniteNumber(attrs.height);
    if ([x, y, width, height].some((v) => v === undefined)) continue;
    const rawId = attrs['data-composition-frame-id'] ?? `group-${groups.length}`;
    const id = decodeEntities(rawId);
    const kind = decodeEntities(attrs['data-composition-frame-kind'] || 'group');
    const label = decodeEntities(attrs['data-composition-frame-label'] || id);
    const member_ids = nodes
      .filter((node) => (
        Number.isFinite(node.x) && Number.isFinite(node.y)
        && Number.isFinite(node.width) && Number.isFinite(node.height)
        && node.x + node.width / 2 >= x && node.x + node.width / 2 <= x + width
        && node.y + node.height / 2 >= y && node.y + node.height / 2 <= y + height
      ))
      .map((node) => node.id);
    groups.push({ id, external_id: id, kind, label, x, y, width, height, member_ids });
  }
  return groups;
}

function pushQueued(map, key, entry) {
  let list = map.get(key);
  if (!list) {
    list = [];
    map.set(key, list);
  }
  list.push(entry);
}

function takeQueuedLabel(map, key, expectedText) {
  const list = map.get(key);
  if (!list?.length) return undefined;
  if (expectedText !== undefined) {
    const matchIndex = list.findIndex((entry) => !entry.used && entry.text === expectedText);
    if (matchIndex >= 0) {
      list[matchIndex].used = true;
      return list[matchIndex];
    }
    return undefined;
  }
  const next = list.find((entry) => !entry.used);
  if (!next) return undefined;
  next.used = true;
  return next;
}

function extractSvgEdgeLabels(svg) {
  const byId = new Map();
  const byPair = new Map();
  const labelGroupPattern = /<g\b([^>]*\bdata-edge-from="[^"]*"[^>]*)>([\s\S]*?)<\/g>/gi;
  for (const match of svg.matchAll(labelGroupPattern)) {
    const attrs = tagAttributes(match[1]);
    const body = match[2];
    if (/\bdata-composition-points=/.test(body)) continue;
    const rectMatch = body.match(/<rect\b([^>]*)>/i);
    if (!rectMatch) continue;
    const rect = tagAttributes(rectMatch[1]);
    const x = asFiniteNumber(rect.x);
    const y = asFiniteNumber(rect.y);
    const width = asFiniteNumber(rect.width);
    const height = asFiniteNumber(rect.height);
    if ([x, y, width, height].some((v) => v === undefined)) continue;
    const textMatch = body.match(/<text\b([^>]*)>/i);
    const textAttrs = textMatch ? tagAttributes(textMatch[1]) : {};
    const ax = asFiniteNumber(textAttrs.x) ?? x + width / 2;
    const ay = asFiniteNumber(textAttrs.y) ?? y + height / 2;
    const from = decodeEntities(attrs['data-edge-from']);
    const to = decodeEntities(attrs['data-edge-to']);
    const rawText = attrs['data-edge-label'] !== undefined ? decodeEntities(attrs['data-edge-label']) : undefined;
    const entry = { rect: { x, y, width, height, anchor: [ax, ay] }, text: rawText, used: false };
    if (attrs['data-edge-id']) {
      pushQueued(byId, decodeEntities(attrs['data-edge-id']), entry);
    }
    pushQueued(byPair, `${from}~${to}`, entry);
  }
  return { byId, byPair };
}

function nonEmptyString(value) {
  return value !== undefined && value !== null && value !== '' ? String(value) : undefined;
}

// Convert a v1 or live compiler layout receipt to archify-layout/v2.
// Note: standalone JSON-serialized v1 workflow receipts cannot recover label
// ownership for edges lacking an authored id, edgeIndex, or labelAt anchor
// because JSON drops the non-enumerable WORKFLOW_LABEL_EDGE_INDEX symbol.
// Callers needing exact workflow v2 ownership should request --layout-format v2
// so conversion runs before JSON serialization.
export function layoutReportToV2(report, {
  diagramType,
  qualityProfile,
  diagnostics,
  ok,
} = {}) {
  if (report?.contract === LAYOUT_V2_CONTRACT) {
    return report;
  }
  const source = report && typeof report === 'object' ? report : {};
  const resolvedType = diagramType ?? source.diagram_type ?? 'unknown';
  const resolvedOk = ok ?? (source.ok !== false);
  const resolvedQuality = qualityProfile ?? source.quality_profile ?? 'standard';
  const rawViewBox = Array.isArray(source.viewBox) && source.viewBox.length >= 2
    ? [Number(source.viewBox[0]), Number(source.viewBox[1])]
    : null;

  const rawLayout = source.layout && typeof source.layout === 'object' ? source.layout : {};
  const mode = rawLayout.mode === 'grid' || rawLayout.mode === 'free' ? rawLayout.mode : 'auto';
  const layout_meta = {
    mode,
    ...(rawLayout.cols !== undefined ? {
      grid: {
        cols: rawLayout.cols,
        ...(rawLayout.cellW !== undefined ? { cellW: rawLayout.cellW } : {}),
        ...(rawLayout.cellH !== undefined ? { cellH: rawLayout.cellH } : {}),
        ...(rawLayout.gapX !== undefined ? { gapX: rawLayout.gapX } : {}),
        ...(rawLayout.gapY !== undefined ? { gapY: rawLayout.gapY } : {}),
      },
    } : {}),
    ...(source.layout_meta?.grid ? { grid: source.layout_meta.grid } : {}),
    ...(source.layout_meta?.aggregated !== undefined ? { aggregated: Boolean(source.layout_meta.aggregated) } : {}),
    ...(source.layout_meta?.original_counts ? { original_counts: source.layout_meta.original_counts } : {}),
    ...(source.layout_meta?.omitted_low_weight_edges !== undefined
      ? { omitted_low_weight_edges: source.layout_meta.omitted_low_weight_edges } : {}),
  };

  const rawNodes = Array.isArray(source.nodes)
    ? source.nodes
    : (Array.isArray(source.components) ? source.components : []);
  const nodes = rawNodes.map((node, index) => {
    const id = String(node.id ?? `node-${index}`);
    const external_id = nonEmptyString(node.external_id) ?? nonEmptyString(node.externalId) ?? id;
    const kind = String(node.kind ?? node.type ?? (node.lane ? 'lane-node' : 'node'));
    const label = String(node.label ?? id);
    return {
      id,
      external_id,
      kind,
      label,
      ...(node.sublabel !== undefined ? { sublabel: node.sublabel } : {}),
      ...(node.tag !== undefined ? { tag: node.tag } : {}),
      ...(Number.isFinite(Number(node.x)) ? { x: Number(node.x) } : {}),
      ...(Number.isFinite(Number(node.y)) ? { y: Number(node.y) } : {}),
      ...(Number.isFinite(Number(node.width)) ? { width: Number(node.width) } : {}),
      ...(Number.isFinite(Number(node.height)) ? { height: Number(node.height) } : {}),
      ...(Number.isInteger(node.row) ? { row: node.row } : {}),
      ...(Number.isInteger(node.col) ? { col: node.col } : {}),
      ...(node.change ? { change: node.change } : {}),
      ...(node.evidence_state ? { evidence_state: node.evidence_state } : {}),
      ...(Array.isArray(node.sources) ? { sources: node.sources } : {}),
      ...(node.aggregate ? { aggregate: node.aggregate } : {}),
    };
  });

  const rawGroups = Array.isArray(source.groups)
    ? source.groups
    : (Array.isArray(source.boundaries) ? source.boundaries
      : (Array.isArray(source.lanes) ? source.lanes : []));
  const groups = rawGroups.map((group, index) => {
    const kind = String(group.kind ?? 'group');
    const id = String(group.id ?? `${kind}-${index}`);
    const external_id = nonEmptyString(group.external_id) ?? nonEmptyString(group.externalId) ?? id;
    const label = String(group.label ?? id);
    const member_ids = Array.isArray(group.member_ids)
      ? group.member_ids.map(String)
      : (Array.isArray(group.wraps) ? group.wraps.map(String) : []);
    const title_rect = group.title_rect ? normalizeLabelRect(group.title_rect) : undefined;
    return {
      id,
      external_id,
      kind,
      label,
      ...(Number.isFinite(Number(group.x)) ? { x: Number(group.x) } : {}),
      ...(Number.isFinite(Number(group.y)) ? { y: Number(group.y) } : {}),
      ...(Number.isFinite(Number(group.width)) ? { width: Number(group.width) } : {}),
      ...(Number.isFinite(Number(group.height)) ? { height: Number(group.height) } : {}),
      member_ids,
      ...(title_rect ? { title_rect } : {}),
    };
  });

  const isWorkflowReceipt = source.contract === 'readable-v2';
  const labels = Array.isArray(source.labels) ? source.labels : [];
  const labelByEdgeIndex = new Map();
  const labelByEdgeId = new Map();
  const labelByPointKey = new Map();
  for (const rect of labels) {
    const hasSymbolOwner = Number.isInteger(rect[WORKFLOW_LABEL_EDGE_INDEX]);
    const anchorOrigin = isWorkflowReceipt
      || ((Object.hasOwn(rect, 'edge') || Object.hasOwn(rect, 'edgeIndex') || hasSymbolOwner)
        && !Array.isArray(rect.labelAt) && !Array.isArray(rect.anchor));
    const normalized = normalizeLabelRect(rect, { anchorOrigin });
    if (!normalized) continue;
    const text = rect.text ?? rect.label;
    const edgeId = nonEmptyString(rect.edge);
    const rawEdgeIndex = hasSymbolOwner
      ? rect[WORKFLOW_LABEL_EDGE_INDEX]
      : (rect.edgeIndex ?? rect.edge_index);
    const entry = { rect: normalized, text, used: false };
    if (Number.isInteger(rawEdgeIndex) && rawEdgeIndex >= 0 && !labelByEdgeIndex.has(rawEdgeIndex)) {
      labelByEdgeIndex.set(rawEdgeIndex, entry);
    }
    if (edgeId) {
      pushQueued(labelByEdgeId, edgeId, entry);
    }
    if (Array.isArray(rect.labelAt) && rect.labelAt.length >= 2) {
      const key = `${Math.round(rect.labelAt[0])},${Math.round(rect.labelAt[1])}`;
      pushQueued(labelByPointKey, key, entry);
    }
  }

  const rawEdges = Array.isArray(source.edges)
    ? source.edges
    : (Array.isArray(source.connections) ? source.connections : []);
  const preparedEdges = rawEdges.map((edge, index) => ({
    edge,
    index,
    from: String(edge.from),
    to: String(edge.to),
    points: normalizePoints(edge.points),
    authoredId: nonEmptyString(edge.id),
    matchedLabel: undefined,
  }));

  // Match exact edgeIndex first, then explicit edge IDs, then exact anchor points.
  // Never guess-attach un-ided labels lacking edgeIndex by polyline distance.
  const edgeIdCounts = new Map();
  for (const item of preparedEdges) {
    const { edge, index, from, to, authoredId } = item;
    const baseId = authoredId ?? `${from}->${to}`;
    const seen = edgeIdCounts.get(baseId) ?? 0;
    edgeIdCounts.set(baseId, seen + 1);
    item.baseId = baseId;
    item.id = seen === 0 ? baseId : `${baseId}#${seen}`;
    item.external_id = nonEmptyString(edge.external_id)
      ?? nonEmptyString(edge.externalId)
      ?? authoredId
      ?? item.id;
    const expectedText = edge.label !== undefined && edge.label !== null ? String(edge.label) : undefined;
    const indexedLabel = labelByEdgeIndex.get(index);
    if (indexedLabel && !indexedLabel.used) {
      indexedLabel.used = true;
      item.matchedLabel = indexedLabel;
    }
    if (!item.matchedLabel && authoredId) {
      item.matchedLabel = takeQueuedLabel(labelByEdgeId, authoredId, expectedText)
        ?? takeQueuedLabel(labelByEdgeId, authoredId);
    }
    if (!item.matchedLabel && Array.isArray(edge.labelAt) && edge.labelAt.length >= 2) {
      const key = `${Math.round(edge.labelAt[0])},${Math.round(edge.labelAt[1])}`;
      item.matchedLabel = takeQueuedLabel(labelByPointKey, key, expectedText)
        ?? takeQueuedLabel(labelByPointKey, key);
    }
  }

  const edges = preparedEdges.map((item) => {
    const { edge, id, external_id, from, to, points, matchedLabel } = item;
    const label = edge.label !== undefined && edge.label !== null
      ? String(edge.label)
      : (matchedLabel?.text !== undefined ? String(matchedLabel.text) : undefined);
    const label_rect = normalizeLabelRect(edge.label_rect) ?? matchedLabel?.rect;
    return {
      id,
      external_id,
      from,
      to,
      variant: String(edge.variant ?? 'default'),
      ...(label !== undefined ? { label } : {}),
      points,
      ...(label_rect ? { label_rect } : {}),
      ...(edge.change ? { change: edge.change } : {}),
      ...(edge.meta_edge ? { meta_edge: edge.meta_edge } : {}),
    };
  });

  const resolvedDiagnostics = diagnostics ?? (Array.isArray(source.diagnostics) ? source.diagnostics : []);
  return {
    contract: LAYOUT_V2_CONTRACT,
    ok: resolvedOk,
    diagram_type: resolvedType,
    quality_profile: resolvedQuality,
    ...(rawViewBox ? { viewBox: rawViewBox } : { viewBox: null }),
    layout_meta,
    nodes,
    groups,
    edges,
    diagnostics: resolvedDiagnostics,
  };
}

export function layoutReportV2FromSvg(svg, diagramType, options = {}) {
  const base = layoutReportFromSvg(svg, diagramType);
  const groups = extractSvgGroups(svg, base.nodes);
  const { byId, byPair } = extractSvgEdgeLabels(svg);
  const edges = base.edges.map((edge) => {
    const expectedText = edge.label !== undefined && edge.label !== null ? String(edge.label) : undefined;
    const edgeId = nonEmptyString(edge.id);
    const match = (edgeId ? (takeQueuedLabel(byId, edgeId, expectedText) ?? takeQueuedLabel(byId, edgeId)) : undefined)
      ?? (expectedText !== undefined ? takeQueuedLabel(byPair, `${edge.from}~${edge.to}`, expectedText) : undefined)
      ?? (expectedText === undefined ? undefined : takeQueuedLabel(byPair, `${edge.from}~${edge.to}`));
    return match?.rect ? { ...edge, label_rect: match.rect } : edge;
  });
  return layoutReportToV2({ ...base, groups, edges }, { ...options, diagramType });
}

function svgNodeBounds(body) {
  const rect = body.match(/<rect\b[^>]*>/);
  if (rect) {
    const attrs = tagAttributes(rect[0]);
    const [x, y, width, height] = ['x', 'y', 'width', 'height'].map(key => Number(attrs[key]));
    if ([x, y, width, height].every(Number.isFinite)) return { x, y, width, height };
  }
  const circle = body.match(/<circle\b[^>]*>/);
  if (circle) {
    const attrs = tagAttributes(circle[0]);
    const [cx, cy, r] = [Number(attrs.cx), Number(attrs.cy), Number(attrs.r)];
    if ([cx, cy, r].every(Number.isFinite)) return { x: cx - r, y: cy - r, width: 2 * r, height: 2 * r };
  }
  const polygon = body.match(/<polygon\b[^>]*>/);
  const points = polygon && tagAttributes(polygon[0]).points?.trim().split(/[\s,]+/).map(Number);
  if (!points?.length || points.length % 2 || !points.every(Number.isFinite)) return {};
  const xs = points.filter((_, index) => index % 2 === 0);
  const ys = points.filter((_, index) => index % 2 === 1);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(1, Math.max(...xs) - x), height: Math.max(1, Math.max(...ys) - y) };
}

export function layoutReportFromSvg(svg, diagramType) {
  const viewBoxMatch = svg.match(/<svg[^>]*\sviewBox="([^"]*)"/);
  const viewBox = viewBoxMatch ? viewBoxMatch[1].trim().split(/[\s,]+/).map(Number).slice(2) : null;
  const nodes = [];
  const seenNodes = new Set();
  const nodePattern = /<g\b([^>]*\bdata-node-id="[^"]*"[^>]*)>([\s\S]*?)<\/g>/g;
  for (const match of svg.matchAll(nodePattern)) {
    const group = tagAttributes(match[1]);
    const id = decodeEntities(group['data-node-id']);
    if (seenNodes.has(id)) continue;
    seenNodes.add(id);
    nodes.push({
      id,
      label: decodeEntities(group['data-node-label'] || id),
      ...(group['data-node-kind'] ? { kind: decodeEntities(group['data-node-kind']) } : {}),
      ...svgNodeBounds(match[2]),
    });
  }
  const edges = [];
  const byId = new Map();
  const groups = [];
  for (const [tag, closing, name, attributes] of svg.matchAll(/<(\/?)(g|path)\b([^>]*)>/gi)) {
    const group = name.toLowerCase() === 'g';
    if (closing) {
      if (group) groups.pop();
      continue;
    }
    const values = tagAttributes(attributes);
    let from = values['data-edge-from'] ?? values['data-composition-edge-from'];
    let to = values['data-edge-to'] ?? values['data-composition-edge-to'];
    let id = values['data-edge-id'] ?? values['data-composition-edge-id'];
    let label = values['data-edge-label'];
    if (group) {
      if (!/\/\s*>$/.test(tag)) {
        groups.push(from !== undefined && to !== undefined ? { from, to, id, key: values['data-edge-key'], label } : null);
      }
    } else {
      for (let index = groups.length - 1; index >= 0; index--) {
        const parent = groups[index];
        if (!parent || (from !== undefined && from !== parent.from) || (to !== undefined && to !== parent.to)) continue;
        from ??= parent.from;
        to ??= parent.to;
        id ??= parent.id ?? values['data-edge-key'] ?? parent.key;
        label ??= parent.label;
        break;
      }
    }
    if (from === undefined || to === undefined) continue;
    const route = values['data-composition-points'];
    if (route === undefined && label === undefined) continue;
    // A separate label group can precede or follow the routed path.
    id ??= values['data-edge-key'] ?? `${from}~${to}`;
    const entry = byId.get(id) ?? { id: decodeEntities(id), from: decodeEntities(from), to: decodeEntities(to) };
    byId.set(id, entry);
    if (label !== undefined) entry.label = decodeEntities(label);
    if (route !== undefined && !entry.points) {
      entry.points = route.split(';').filter(Boolean).map(point => point.split(',').map(Number));
      edges.push(entry);
    }
  }
  return {
    ok: true,
    diagram_type: diagramType,
    contract: `archify-${diagramType}-layout-v1`,
    ...(viewBox ? { viewBox } : {}),
    nodes,
    edges,
  };
}
