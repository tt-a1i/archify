// Browser stub for archify/renderers/shared/cli.mjs (only renderFile() CLI path imports it).
export * from '../../../../archify/renderers/shared/svg-semantics.mjs';
export * from '../../../../archify/renderers/shared/diagram-semantics.mjs';
export function loadDiagram() { throw new Error('loadDiagram is CLI-only.'); }
export async function loadDiagramWithBrandMarks() { throw new Error('loadDiagramWithBrandMarks is CLI-only.'); }
export function renderDiagramHtml() { throw new Error('renderDiagramHtml is CLI-only.'); }
export function writeDiagram() { throw new Error('writeDiagram is CLI-only.'); }
export function publishOutputAtomically() { throw new Error('publishOutputAtomically is CLI-only.'); }
