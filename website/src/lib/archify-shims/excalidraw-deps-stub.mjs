// Browser stubs for Node-only helpers imported by excalidraw-export.mjs.
// The editor calls excalidrawScene() directly with a live browser DOM <svg>.
export const BAKE_THEMES = ['light', 'dark'];
export const BAKE_PRESETS = ['classic', 'signal-flow', 'blueprint', 'editorial', 'sketch', 'pastel', 'playbook', 'notebook'];
export const EXPORT_TYPES = ['architecture', 'workflow', 'sequence', 'dataflow', 'lifecycle', 'erd', 'class', 'tree', 'timeline', 'waterfall'];
export class SvgExportError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = 'SvgExportError';
    Object.assign(this, details);
  }
}
export function loadViewerStyles() { throw new Error('loadViewerStyles is CLI-only.'); }
export function resolveThemeVariables() { return new Map(); }
export function renderDiagramHtml() { throw new Error('renderDiagramHtml is CLI-only.'); }
export function resolveOutputPath() { throw new Error('resolveOutputPath is CLI-only.'); }
export function createOwnedTempDirectory() { throw new Error('createOwnedTempDirectory is CLI-only.'); }
export function writeStoryOutput() { throw new Error('writeStoryOutput is CLI-only.'); }
export function parse() { throw new Error('html-parser is unused when passing a live DOM SVG.'); }
