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

export const ALL_DIAGRAM_TYPES = Object.freeze([
  ...NATIVE_DIAGRAM_TYPES,
  'explainer',
]);
