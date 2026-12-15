// Hints are not verified edits. Never apply them automatically or replace
// a renderer's joint repair, which may depend on other diagnostic indexes.
const routeFields = ['route', 'fromSide', 'toSide', 'via', 'channelX', 'channelY',
  'labelAt', 'labelSegment', 'labelDx', 'labelDy'];
const placement = {
  architecture: ['components', ['pos', 'size']],
  workflow: ['nodes', ['width', 'height', 'yOffset']],
  erd: ['entities', ['row', 'col', 'pos']],
  dataflow: ['nodes', ['row', 'yOffset', 'width', 'height']],
};

function geometryPaths(diagram, subject) {
  const [collection, fields] = placement[diagram.diagram_type] ?? [];
  const paths = [];
  function include(key, index, keys) {
    const item = diagram[key]?.[index];
    for (const field of keys) {
      if (item?.[field] !== undefined && item[field] !== 'auto') paths.push(`/${key}/${index}/${field}`);
    }
  }
  if (subject.collection) include(subject.collection, subject.index, routeFields);
  for (const id of [subject.from, subject.to]) {
    if (id) include(collection, diagram[collection]?.findIndex(n => n.id === id), fields ?? []);
  }
  return paths;
}

function hint(diagram, { code, subject = {}, evidence = {} }, automatic) {
  const { path } = subject;
  if (code === 'schema/maxLength' && /^\/\w+\/\d+\/sources\/\d+\/label$/.test(path)) {
    const limit = evidence.limit;
    return `${path} accepts 1–${limit} characters. Use a short source caption (for example "applyEvent"). Keep the full claim in its explanation or card and preserve the repository, file, revision and line range.`;
  }
  if (automatic) return;
  if (diagram.diagram_type === 'workflow') {
    if (code === 'schema/maximum' && /^\/nodes\/\d+\/col$/.test(path)) {
      return `${path} accepts integer columns 0–${evidence.limit} in positioned mode. For example, use col: 5 only if the lane slot is free and the step order is unchanged. If geometry is optional, migrate the entire workflow to v2 automatic layout and preserve all ordering and phase membership.`;
    }
    if (['workflow/explicit-pin-conflict', 'workflow/route-preset-conflict'].includes(code)) {
      const i = diagram.edges?.findIndex(e => e.id === subject.edge);
      const base = path?.replace(/\/route$/, '') ?? (i >= 0 ? `/edges/${i}` : undefined);
      if (!base) return;
      const pins = evidence.conflictingPins?.map(pin => pin.path).filter(Boolean) ?? [];
      const siblings = routeFields.slice(1).filter(k => diagram.edges?.[i]?.[k] !== undefined).map(k => base + '/' + k);
      const other = [...new Set([...pins, ...siblings])].filter(p => p !== base + '/route');
      return `If the route is optional, set ${base}/route to "auto"${other.length ? ' and review dependent pins ' + other.join(', ') + ' (omit only optional pins)' : ''}. Allowed presets are auto, straight, drop, outside-right, return-left, bottom-channel and up-channel. Keep endpoints, labels and required geometry.`;
    }
    if (/^workflow\/node-(?:sub)?label-overflow$/.test(code) && Number.isFinite(evidence.requiredWidthPx)) {
      const field = path?.replace(/\/(?:sub)?label$/, '/width');
      if (field) return `For this text, ${field} needs at least ${evidence.requiredWidthPx}px. If size is flexible, try ${field} = ${Math.ceil(evidence.requiredWidthPx / 4) * 4}. Preserve the text and recheck adjacent tracks.`;
    }
  }
  if (/^composition\/(ambiguous-corridor|proper-crossing|short-interior-segment|label-route-clearance)$/.test(code)) {
    const refs = [subject, evidence.otherRelationship].filter(Boolean);
    const paths = [...new Set(refs.flatMap(ref => geometryPaths(diagram, ref)))];
    if (!paths.length) return;
    const example = diagram.diagram_type === 'erd' ? 'omit row and col together on every entity for automatic placement'
      : diagram.diagram_type === 'architecture' ? 'use layout.mode "auto" and omit component positions'
        : diagram.diagram_type === 'dataflow' ? 'omit row to let the stage choose a free slot' : 'omit optional side pins and use route "auto"';
    return `Check ${paths.join(', ')}. If geometry is optional, for example, ${example}. Keep all endpoints, semantics and required pins.`;
  }
}

export function addAuthorRepairs(receipt, bytes) {
  if (!bytes || receipt.ok || !receipt.diagnostics?.length) return;
  let diagram;
  try { diagram = JSON.parse(bytes); } catch { return; }
  if (!diagram || diagram.diagram_type !== receipt.type) return;
  for (const entry of receipt.diagnostics) {
    if (entry.evidence?.verifiedRepair || entry.severity === 'warning') continue;
    const fix = hint(diagram, entry, receipt.layoutMode === 'automatic');
    if (fix) entry.supportedFixes = [...(entry.supportedFixes ?? []), fix];
  }
}
