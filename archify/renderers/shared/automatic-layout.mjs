// Inspect only authored fields, before compilers add their own measurements.
// Workflow columns, Sequence times and Dataflow stages are required inputs.
export function usesAutomaticLayout(diagram, { allowLabelOffsets = false } = {}) {
  if (!diagram?.diagram_type || diagram.diagram_type === 'explainer') return false;
  if (diagram.meta?.viewBox !== undefined || diagram.meta?.column_fit !== undefined) return false;
  if (Object.keys(diagram.layout ?? {}).some(key => key !== 'mode')) return false;
  const any = (collection, predicate) => Array.isArray(collection) && collection.some(predicate);
  const specified = (item, keys) => keys.some(key => item?.[key] !== undefined);
  if (any(diagram.boundaries, frame => frame?.pad !== undefined)) return false;
  for (const nodes of [diagram.components, diagram.nodes, diagram.types, diagram.entities]) {
    if (any(nodes, node => specified(node, ['pos', 'size', 'width', 'height', 'yOffset', 'row'])
        || (diagram.diagram_type !== 'workflow' && node?.col !== undefined))) return false;
  }
  if (diagram.diagram_type === 'workflow' && diagram.layout?.mode === 'auto') return true;
  for (const edges of [diagram.connections, diagram.edges, diagram.flows, diagram.relationships]) {
    if (any(edges, edge => specified(edge, ['via', 'channelX', 'channelY', 'bias', 'width', 'labelAt', 'labelSegment'])
      || (!allowLabelOffsets && specified(edge, ['labelDx', 'labelDy']))
      || [edge?.route, edge?.fromSide, edge?.toSide].some(value => value !== undefined && value !== 'auto'))) return false;
  }
  return true;
}

const geometryCodes = new Set([
  'architecture/connection-label-overlap', 'architecture/boundary-connection-label-overlap',
  'architecture/component-label-overflow', 'architecture/component-sublabel-overflow',
  'architecture/component-tag-overflow', 'architecture/component-text-height',
  'workflow/node-overlap', 'workflow/column-capacity', 'workflow/viewbox-capacity',
  'workflow/group-caption-obscured', 'workflow/label-heading-overlap', 'workflow/label-node-overlap',
  'workflow/short-edge', 'workflow/solver-budget-exhausted', 'workflow/vertical-stack-clearance',
  'workflow/sublabel-readability', 'workflow/non-finite-node-geometry',
  'workflow/node-label-overflow', 'workflow/node-sublabel-overflow', 'workflow/node-tag-overflow',
  'sequence/activation-start', 'sequence/message-label-overlap', 'sequence/message-spacing', 'sequence/note-canvas-limit',
  'sequence/note-overlap', 'sequence/note-segment-border', 'sequence/participant-canvas-width',
  'sequence/participant-label-overflow', 'sequence/participant-sublabel-overflow',
  'sequence/segment-label-overlap', 'sequence/segment-message-border-run',
  'sequence/segment-title-overlap', 'sequence/timeline-height',
  'dataflow/node-above-area', 'dataflow/node-below-area', 'dataflow/node-overlap', 'dataflow/node-overlap-summary',
  'dataflow/node-label-overflow', 'dataflow/node-sublabel-overflow', 'dataflow/node-tag-overflow',
  'dataflow/stage-canvas-width', 'dataflow/stage-capacity', 'dataflow/stage-header-overflow', 'dataflow/stage-row-search-limit',
  'class/type-outside-canvas', 'class/type-overlap', 'class/type-overlap-summary', 'class/title-text-capacity',
  'erd/entity-outside-canvas', 'erd/entity-overlap-summary', 'erd/attribute-text-capacity',
  'erd/header-text-capacity', 'erd/domain-not-drawn',
  'lifecycle/crowded-side-transitions', 'lifecycle/label-unplaced', 'lifecycle/too-wide',
  'tree/canvas-overflow', 'timeline/header-overflow', 'waterfall/header-overflow', 'waterfall/operation-caption-overlap',
  'viewer/viewport-overflow', 'viewer/diagram-clipped', 'viewer/projected-text-readability',
  'viewer/chrome-legend-clearance', 'viewer/chrome-stage-clearance', 'viewer/workflow-group-caption-obscured',
  'viewer/primary-label-collision', 'artifact/finite-svg', 'artifact/orthogonal-arrows', 'artifact/legend-clearance',
]);

export function isLayoutDiagnostic({ code, message = '', evidence }) {
  // Legacy layout/constraint also covers duplicate IDs, missing references
  // and invalid memberships. Keep unrecognized input problems actionable.
  if (code === 'layout/constraint') {
    if (evidence?.duplicateId !== undefined || evidence?.candidates) return false;
    const problem = message.replace(/"[^"]*"/g, '""');
    if (problem.includes('memberships partially overlap')) return false;
    if (/^(?:Participant|Component|Node) "" brand top rail leaves /.test(problem)) return true;
    return /^(?:Boundary labels? |\[composition\/)/.test(problem)
      || /\b(?:overlaps?|too short|wider than|apart in lane|bounds of|collides with|non-finite coordinates|final frame|viewBox|canvas|column distance|outside the readable timeline|needs grid row\/col|needs pos)\b/.test(problem);
  }
  return /^(?:composition|clean-flow|layout|legend)\//.test(code) || geometryCodes.has(code);
}
