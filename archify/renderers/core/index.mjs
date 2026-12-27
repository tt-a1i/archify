// Pure browser-safe Archify core entry point.
// Boundary contract (enforced by test/renderer-import-pure-core.test.mjs):
// - Zero node:* imports (static or dynamic)
// - Zero process.* globals
// - Never statically binds archify/assets/template.html or generated-validators.mjs

export {
  caseInsensitiveEnv,
  rendererContext,
  rendererEnv,
  withRendererContext,
} from '../shared/renderer-context-core.mjs';

export {
  createDiagnosticsRuntime,
  diagnosticKey,
  duplicateDeclarationDiagnostics,
  formatDiagnostics,
  normalizedDiagnostic,
  plainObject,
  recordDiagnostic,
  rendererFailure,
  resetDiagnosticRecording,
  throwDiagnosticError,
  throwDiagnosticProblems,
  withAsyncDiagnosticSuppression,
  withDiagnosticRecordingSuppressed,
  withIsolatedDiagnosticRecording,
  withoutCardMessage,
  withoutCardRepairs,
} from '../shared/diagnostics-core.mjs';

export {
  BRAND_COLLECTIONS,
  RESOLVED_MARK,
  asBrandUrl,
  attachBrandMark,
  brandLabelFitWidth,
  brandMarkFor,
  brandMetadataFor,
  brandTopRailProblem,
  cloneDiagramWithBrandMarks,
  findBrandMark,
  listBrandMarks,
  lookupForms,
  measureBrandTopRailProblem,
  normalizeBrandSourceUrl,
  renderBrandMark,
} from '../shared/brand-marks-lookup.mjs';

export {
  LAYOUT_V2_CONTRACT,
  WORKFLOW_LABEL_EDGE_INDEX,
  boundaryBox,
  componentBox,
  connectionPath,
  entityBox,
  layoutReportFromSvg,
  layoutReportToV2,
  layoutReportV2FromSvg,
  normalizeLayoutFormat,
  parseLayoutFormatArg,
} from '../shared/layout-report.mjs';

export {
  DESKTOP_READABILITY_VIEWPORT,
  DESKTOP_READER_DIAGRAM_WIDTH,
  meetsDesktopReadabilityFloor,
  minimumReadableSourceTextPx,
} from '../shared/desktop-readability.mjs';

export { createSpatialGrid } from '../shared/spatial-grid.mjs';
export { ALL_DIAGRAM_TYPES, NATIVE_DIAGRAM_TYPES, SVG_DIAGRAM_TYPES } from '../shared/diagram-types.mjs';
export { NODE_COLLECTIONS } from '../shared/node-collections.mjs';
export { NODE_CARD_ATTR, nodeCardStyle } from '../shared/node-card-style.mjs';
export { gridLayout, resolveComponentPos } from '../architecture/grid.mjs';
