export const NATIVE_DIAGRAM_TYPES = Object.freeze([
  'architecture',
  'workflow',
  'sequence',
  'dataflow',
  'lifecycle',
  'erd',
  'tree',
  'class',
  'timeline',
  'waterfall',
]);

export const SVG_DIAGRAM_TYPES = Object.freeze([
  ...NATIVE_DIAGRAM_TYPES,
  'canvas',
]);

export const ALL_DIAGRAM_TYPES = Object.freeze([
  ...SVG_DIAGRAM_TYPES,
  'explainer',
]);
